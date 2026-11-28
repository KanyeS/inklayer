using System.Collections.Concurrent;
using Inklayer.Api.Features.Annotations;
using Inklayer.Api.Features.Sharing;

namespace Inklayer.Api.Features.Diagrams;

/// <summary>
/// Pictures render_diagram drew, at short-lived addresses (<c>/diagram-files/&lt;token&gt;.gif</c>) an AI assistant can
/// download, to save the file for a pull request or a README. The token is long and random; files are kept in memory for
/// <see cref="KeepFor"/> (at most <see cref="MaxFiles"/> and <see cref="MaxBytes"/> in all, oldest dropped first). No
/// sign-in; rate-limited like share links; never indexed or run.
/// </summary>
internal sealed class DiagramFiles(TimeProvider clock)
{
    public const string PathPrefix = "/diagram-files";
    public static readonly TimeSpan KeepFor = TimeSpan.FromMinutes(15);
    private const int MaxFiles = 40;
    private const long MaxBytes = 48L * 1024 * 1024;

    private readonly ConcurrentDictionary<string, Entry> files = new(StringComparer.Ordinal);

    /// <summary>Keeps the picture and returns its file name (token and extension).</summary>
    public string Add(DiagramPicture picture)
    {
        Prune();
        var name = $"{PublicMediaEndpoints.NewToken()}.{Extension(picture.ContentType)}";
        files[name] = new Entry(picture, clock.GetUtcNow() + KeepFor);
        // Over the limits: the oldest go.
        foreach (var old in files.OrderBy(f => f.Value.Expires).ToList())
        {
            if (files.Count <= MaxFiles && files.Values.Sum(f => (long)f.Picture.Bytes.Length) <= MaxBytes)
            {
                break;
            }

            files.TryRemove(old.Key, out _);
        }

        return name;
    }

    public DiagramPicture? Get(string name) =>
        files.TryGetValue(name, out var entry) && entry.Expires > clock.GetUtcNow() ? entry.Picture : null;

    public static string Extension(string contentType) => contentType switch
    {
        "image/gif" => "gif",
        "image/svg+xml" => "svg",
        _ => "png",
    };

    public static IEndpointRouteBuilder Map(IEndpointRouteBuilder app)
    {
        app.MapGet($"{PathPrefix}/{{file}}", (string file, HttpContext http, DiagramFiles files) =>
            {
                var picture = files.Get(file);
                if (picture is null)
                {
                    return Results.NotFound();
                }

                var headers = http.Response.Headers;
                headers["X-Robots-Tag"] = "noindex, nofollow";
                headers.XContentTypeOptions = "nosniff";
                headers.ContentSecurityPolicy = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
                headers.CacheControl = "private, max-age=900";
                return Results.File(picture.Bytes, picture.ContentType, $"diagram.{Extension(picture.ContentType)}");
            })
            .AllowAnonymous().RequireRateLimiting(PublicShareEndpoints.RateLimitPolicy).ExcludeFromDescription();
        return app;
    }

    private void Prune()
    {
        var now = clock.GetUtcNow();
        foreach (var (name, entry) in files)
        {
            if (entry.Expires <= now)
            {
                files.TryRemove(name, out _);
            }
        }
    }

    private sealed record Entry(DiagramPicture Picture, DateTimeOffset Expires);
}
