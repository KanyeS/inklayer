using System.Security.Cryptography;
using Inklayer.Api.Access;
using Inklayer.Api.Features.Docs;
using Inklayer.Api.Features.Media;
using Inklayer.Api.Features.Storage;
using Inklayer.Domain.Authorization;
using Inklayer.Domain.Docs;
using Inklayer.Infrastructure.Persistence;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Inklayer.Api.Features.Sites;

/// <summary>A one-off way to upload a version from a terminal (an AI assistant's, through MCP): see <see cref="SiteUploadTokens"/>.</summary>
/// <param name="UploadUrl">POST the zip here, with the token in the <c>X-Inklayer-Upload-Token</c> header.</param>
/// <param name="Command">A curl command that does it, given <c>site.zip</c> in the current folder.</param>
public sealed record SiteUploadTicket(string UploadUrl, string Token, DateTime ExpiresAt, string Command);

/// <summary>
/// Upload tokens: they let a terminal upload one site's next version as the person who asked for it, without their sign-in.
/// An AI assistant gets one through MCP (whose server can't read the person's files) and sends the zip with curl, so the
/// files never pass through the assistant. Each token is for one site and one person, lasts 15 minutes, and the person's
/// access is checked again when it's used. It goes in a header, never the address, so it isn't written to logs.
/// </summary>
internal sealed class SiteUploadTokens(IDataProtectionProvider protection, TimeProvider clock)
{
    public const string Header = "X-Inklayer-Upload-Token";
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(15);

    private ITimeLimitedDataProtector Protector => protection.CreateProtector("Inklayer.Sites.Upload.v1").ToTimeLimitedDataProtector();

    public (string Token, DateTime ExpiresAt) Issue(Guid docId, Guid userId)
    {
        var expires = clock.GetUtcNow() + Lifetime;
        return (Protector.Protect($"{docId:N}:{userId:N}", expires), expires.UtcDateTime);
    }

    /// <summary>The site and person a token is for, or null when it's not one of ours or has expired.</summary>
    public (Guid DocId, Guid UserId)? Read(string? token)
    {
        if (string.IsNullOrEmpty(token))
        {
            return null;
        }

        try
        {
            var parts = Protector.Unprotect(token, out var expires).Split(':');
            return expires > clock.GetUtcNow() && parts.Length == 2 && Guid.TryParse(parts[0], out var docId) && Guid.TryParse(parts[1], out var userId)
                ? (docId, userId) : null;
        }
        catch (CryptographicException)
        {
            return null;
        }
    }
}

internal static partial class SiteEndpoints
{
    private static void MapTokenUpload(IEndpointRouteBuilder app) =>
        app.MapPost("/api/sites/uploads", TokenUploadAsync).WithTags("Sites").AllowAnonymous()
            .Produces<SiteUploadResponse>(StatusCodes.Status201Created).Produces<SiteUploadResponse>(StatusCodes.Status422UnprocessableEntity)
            .WithMetadata(new RequestSizeLimitAttribute(MaxZipBytes + (64 * 1024)))
            .WithSummary("Upload a version with a one-off token from get_site_upload_url (MCP), in the X-Inklayer-Upload-Token header: the built site as a zip, sent as the body");

    /// <summary>A ticket for uploading the site's next version from a terminal as the caller (Commenter and above).</summary>
    internal static async Task<SiteUploadTicket> TicketAsync(Guid docId, HttpRequest request, AccessService access, CurrentUser currentUser, InklayerDbContext db, SiteUploadTokens tokens, CancellationToken ct)
    {
        if (await SiteAsync(docId, Permission.Comment, access, db, ct) is { Denied: { } denied })
        {
            throw new ModelContextProtocol.McpException((denied as IStatusCodeHttpResult)?.StatusCode == StatusCodes.Status404NotFound
                ? "That isn't a hosted site, or you can't see it."
                : "You can't upload to this site: it needs Commenter or above.");
        }

        var (token, expires) = tokens.Issue(docId, currentUser.Id!.Value);
        var url = $"{Auth.McpResource.Origin(request)}/api/sites/uploads";
        var command = $"curl --fail-with-body -sS -X POST -H 'Content-Type: application/zip' -H '{SiteUploadTokens.Header}: {token}' --data-binary @site.zip '{url}'";
        return new SiteUploadTicket(url, token, expires, command);
    }

    private static async Task<IResult> TokenUploadAsync(
        HttpRequest request, SiteUploadTokens tokens, InklayerDbContext db, IMediaStore store, StorageMeter meter, SiteScanner scanner, DocIndexer indexer,
        IOptions<SiteOptions> options, IConfiguration configuration, TimeProvider clock, ILogger<SiteUpload> logger, CancellationToken ct)
    {
        if (tokens.Read(request.Headers[SiteUploadTokens.Header]) is not var (docId, userId))
        {
            return TypedResults.Problem(statusCode: StatusCodes.Status401Unauthorized,
                title: "That upload token isn't valid or has expired. Ask for a new one (get_site_upload_url).");
        }

        // Checked again now: the person may have lost access since the token was made.
        var role = await DocAccess.RoleAsync(db, userId, docId, includeDeleted: false, ct);
        var site = await db.HostedSites.AsNoTracking().SingleOrDefaultAsync(s => s.DocId == docId, ct);
        if (role is null || site is null || !await db.Docs.AnyAsync(d => d.Id == docId && d.Kind == DocKinds.Site && d.DeletedAt == null, ct))
        {
            return TypedResults.NotFound();
        }

        if (!role.Role.Grants(Permission.Comment))
        {
            return TypedResults.Problem(statusCode: StatusCodes.Status403Forbidden, title: "You can no longer upload to this site.");
        }

        return await ReceiveAsync(docId, site, userId, request, db, store, meter, scanner, indexer, options, configuration, clock, logger, ct);
    }
}
