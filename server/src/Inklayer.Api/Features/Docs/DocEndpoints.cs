using System.ComponentModel.DataAnnotations;
using Inklayer.Api.Access;
using Inklayer.Api.Features.Live;
using Inklayer.Api.Hosting;
using Inklayer.Domain.Authorization;
using Inklayer.Domain.Docs;
using Inklayer.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Inklayer.Api.Features.Docs;

/// <param name="DisplayName">The name they chose to be shown as, or their real name.</param>
/// <param name="FullName">Their real name, from their sign-in provider (shown on hover).</param>
public sealed record DocActor(Guid Id, string DisplayName, string? FullName = null);

/// <param name="Icon">A Lucide icon name chosen for the doc, or null for the default.</param>
/// <param name="Color">The icon's colour, <c>#rrggbb</c>, or null for the theme's.</param>
/// <param name="Kind">A markdown doc, a board of cards, or a kanban of tasks.</param>
public sealed record DocSummaryResponse(
    Guid Id, string Folder, string Title, DateTime UpdatedAt, IReadOnlyList<string> Tags, string? Icon = null, string? Color = null,
    [property: AllowedValues("doc", "board", "kanban", "site")] string Kind = DocKinds.Doc);

/// <param name="Folders">Every folder, including ones that only exist because a doc is in them, sorted.</param>
/// <param name="Tags">Every #tag in use, with how many docs have it and its icon and colour.</param>
/// <param name="Shared">Docs other organisations share with this one, by title.</param>
public sealed record DocTreeResponse(
    IReadOnlyList<string> Folders, IReadOnlyList<DocSummaryResponse> Docs, bool CanEdit, IReadOnlyList<DocTagCountResponse>? Tags = null,
    IReadOnlyList<SharedDocResponse>? Shared = null);

public sealed record DocLinkResponse(string Text, Guid? DocId, string? Title, string? Folder);

public sealed record DocCommentLinkResponse(Guid AnnotationId, Guid ProjectId, string ProjectName, string? PageUrl, string Body, [property: AllowedValues("Open", "Resolved")] string Status, DocActor Author);

/// <param name="Backlinks">Docs that link here.</param>
/// <param name="CommentBacklinks">Page comments that link here, in projects the caller can view.</param>
/// <param name="Links">Docs this doc links to, including ones that don't exist yet (<c>DocId</c> null).</param>
/// <param name="CanEdit">Whether the caller can edit the text.</param>
/// <param name="CanManage">Whether the caller can rename, move, delete and share the doc: Commenters and above in its own organisation.</param>
/// <param name="SharedFrom">When the caller has the doc only because it's shared with their organisation: the doc's own organisation.</param>
/// <param name="SharedWith">The organisations it's shared with; only for members of its own organisation.</param>
/// <param name="CommentLinks">Comments this doc links to (ids only; <c>GET /api/annotations/{id}</c> has the details).</param>
public sealed record DocResponse(
    Guid Id, Guid OrganizationId, string Folder, string Title, int Version, DateTime CreatedAt, DateTime UpdatedAt, DocActor? UpdatedBy,
    bool CanEdit, IReadOnlyList<string> Tags, IReadOnlyList<DocSummaryResponse> Backlinks, IReadOnlyList<DocCommentLinkResponse> CommentBacklinks,
    IReadOnlyList<DocLinkResponse> Links, IReadOnlyList<Guid> CommentLinks, IReadOnlyList<Notifications.PersonResponse>? People = null,
    string? Icon = null, string? Color = null, bool CanManage = false, DocOrganizationResponse? SharedFrom = null, IReadOnlyList<DocOrgShareResponse>? SharedWith = null,
    [property: AllowedValues("doc", "board", "kanban", "site")] string Kind = DocKinds.Doc);

/// <param name="Id">The organisation.</param>
public sealed record DocOrganizationResponse(Guid Id, string Name);

/// <summary>An organisation a doc is shared with.</summary>
/// <param name="CanEdit">Whether its Commenters and above edit the text, or everyone there only reads it.</param>
public sealed record DocOrgShareResponse(Guid OrganizationId, string Name, bool CanEdit, DateTime SharedAt, DocActor SharedBy);

/// <summary>A doc another organisation shares with this one.</summary>
/// <param name="CanEdit">Whether the caller can edit its text.</param>
public sealed record SharedDocResponse(
    Guid Id, string Title, DateTime UpdatedAt, DocOrganizationResponse From, bool CanEdit, string? Icon = null, string? Color = null,
    [property: AllowedValues("doc", "board", "kanban", "site")] string Kind = DocKinds.Doc);

/// <param name="RelinkDocs">After a rename or move: docs whose text links the old name. The client that renamed rewrites those links.</param>
public sealed record DocChangedResponse(DocResponse Doc, IReadOnlyList<Guid> RelinkDocs);

/// <param name="Kind">"doc" (the default), "board", "kanban" or "site".</param>
/// <param name="KeyPrefix">For a kanban: the prefix of its task keys (<c>WEB</c> for <c>WEB-12</c>); made from the title if left out.</param>
public sealed record CreateDocRequest(string? Folder, string Title, string? Kind = null, string? KeyPrefix = null);

public sealed record UpdateDocRequest(int Version, string? Title, string? Folder);

/// <summary>A doc's icon and colour. Both are replaced: null or empty sets the default.</summary>
public sealed record DocAppearanceRequest(string? Icon, string? Color);

public sealed record FolderRequest(string Path);

public sealed record DocFolderResponse(string Path);

/// <param name="RelinkDocs">Docs whose text links something in the old folder. The client that moved it rewrites those links.</param>
public sealed record DocFolderMovedResponse(IReadOnlyCollection<Guid> RelinkDocs);

public sealed record MoveFolderRequest(string From, string To);

public sealed record DocRevisionResponse(Guid Id, int Version, string Action, DocActor Actor, DateTime OccurredAt, string Folder, string Title);

/// <param name="State">For a board: its Yjs document at this point, to show and restore the cards as they were.</param>
public sealed record DocRevisionContentResponse(
    Guid Id, int Version, string Action, DocActor Actor, DateTime OccurredAt, string Folder, string Title, string Content, byte[]? State = null);

/// <param name="DeletedBy">Who deleted it.</param>
public sealed record DeletedDocResponse(Guid Id, string Folder, string Title, DateTime DeletedAt, DocActor DeletedBy, string? Icon = null, string? Color = null);

public sealed record DocSearchResultResponse(Guid Id, string Folder, string Title, string Snippet);

/// <param name="Icon">The tag's Lucide icon, or null for none.</param>
/// <param name="Color">The tag's colour, <c>#rrggbb</c>, or null for the theme's.</param>
public sealed record DocTagCountResponse(string Tag, int Count, string? Icon = null, string? Color = null);

/// <param name="Board">For a doc node: whether it's a board.</param>
/// <param name="Kanban">For a doc node: whether it's a kanban.</param>
/// <param name="Site">For a doc node: whether it's a hosted site. Comments left on the site are linked to it.</param>
public sealed record DocGraphNode(
    string Id, [property: AllowedValues("doc", "comment")] string Kind, string Label, Guid? DocId, Guid? AnnotationId, string? Folder, string? Icon = null,
    string? Color = null, bool Board = false, bool Kanban = false, bool Site = false);

public sealed record DocGraphEdge(string Source, string Target);

public sealed record DocGraphResponse(IReadOnlyList<DocGraphNode> Nodes, IReadOnlyList<DocGraphEdge> Edges);

/// <summary>
/// Docs: an organisation's knowledge base of markdown notes, Obsidian-style. Everyone in the organisation can read them;
/// Commenters and above create, rename, move and delete them. The text itself is edited live through the docs hub.
/// </summary>
internal static class DocEndpoints
{
    public static IEndpointRouteBuilder MapDocEndpoints(this IEndpointRouteBuilder app)
    {
        var byOrg = app.MapGroup("/api/orgs/{orgId:guid}/docs").WithTags("Docs").RequireAuthorization();
        byOrg.MapGet("/", TreeAsync).WithChangeStamp(ChangeAreas.Docs).Produces<DocTreeResponse>().WithSummary("Folders and docs, with tags");
        byOrg.MapPost("/", CreateAsync).Produces<DocSummaryResponse>(StatusCodes.Status201Created).WithSummary("Create an empty doc (Commenter and above)");
        byOrg.MapPost("/folders", CreateFolderAsync).Produces<DocFolderResponse>(StatusCodes.Status201Created).WithSummary("Create an empty folder");
        byOrg.MapPatch("/folders", MoveFolderAsync).Produces<DocFolderMovedResponse>().WithSummary("Rename or move a folder, with everything in it");
        byOrg.MapDelete("/folders", DeleteFolderAsync).Produces(StatusCodes.Status204NoContent).WithSummary("Delete an empty folder: ?path=");
        byOrg.MapGet("/deleted", DeletedAsync).Produces<List<DeletedDocResponse>>().WithSummary("Deleted docs, most recently deleted first, for restoring");
        byOrg.MapGet("/search", SearchAsync).Produces<List<DocSearchResultResponse>>().WithSummary("Full-text search: ?q=");
        byOrg.MapGet("/lookup", LookupAsync).Produces<List<DocSummaryResponse>>().WithSummary("Docs whose title matches ?q=, for link suggestions");
        byOrg.MapGet("/tags", TagsAsync).Produces<List<DocTagCountResponse>>().WithSummary("Tags with how many docs have each, and each tag's icon and colour");
        byOrg.MapPut("/tags/{tag}", SetTagStyleAsync).Produces<DocTagCountResponse>().WithSummary("Set a #tag's icon and colour (Commenter and above); both empty for the defaults");
        byOrg.MapGet("/graph", GraphAsync).Produces<DocGraphResponse>().WithSummary("Docs and comments as nodes, links as edges");

        // Live co-editing; WebSockets only, signed in with a presence ticket like the presence hub.
        app.MapHub<DocsHub>(Presence.PresenceEndpoints.DocsHubPath, o => o.Transports = Microsoft.AspNetCore.Http.Connections.HttpTransportType.WebSockets);

        var docs = app.MapGroup("/api/docs").WithTags("Docs").RequireAuthorization();
        docs.MapGet("/{docId:guid}", GetAsync).WithChangeStamp(ChangeAreas.Docs).Produces<DocResponse>().WithSummary("A doc's details, links and backlinks (the text comes from the docs hub)");
        docs.MapPatch("/{docId:guid}", UpdateAsync).Produces<DocChangedResponse>().WithSummary("Rename or move a doc");
        docs.MapPut("/{docId:guid}/appearance", SetAppearanceAsync).Produces<DocResponse>().WithSummary("Set the doc's icon and colour (Commenter and above)");
        docs.MapDelete("/{docId:guid}", DeleteAsync).Produces(StatusCodes.Status204NoContent).WithSummary("Delete a doc: ?version=");
        docs.MapPost("/{docId:guid}/restore", RestoreAsync).Produces<DocSummaryResponse>().WithSummary("Bring back a deleted doc where it was (Commenter and above)");
        docs.MapGet("/{docId:guid}/history", HistoryAsync).Produces<List<DocRevisionResponse>>();
        docs.MapGet("/{docId:guid}/history/{revisionId:guid}", RevisionAsync).Produces<DocRevisionContentResponse>();
        DocOrgShareEndpoints.Map(docs);
        return app;
    }

    /* ------------------------------------------------------------------ the tree */

    internal static async Task<IResult> TreeAsync(Guid orgId, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.View, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        var docs = await db.Docs.AsNoTracking().Where(d => d.OrganizationId == orgId && d.DeletedAt == null)
            .Select(d => new { d.Id, d.Folder, d.Title, d.UpdatedAt, d.Icon, d.Color, d.Kind }).ToListAsync(ct);
        var tags = await TagsByDocAsync(db, orgId, ct);
        var folders = await FoldersAsync(db, orgId, ct);
        return TypedResults.Ok(new DocTreeResponse(
            folders,
            [.. docs.OrderBy(d => d.Folder, StringComparer.OrdinalIgnoreCase).ThenBy(d => d.Title, StringComparer.OrdinalIgnoreCase)
                .Select(d => new DocSummaryResponse(d.Id, d.Folder, d.Title, d.UpdatedAt, tags.GetValueOrDefault(d.Id, []), d.Icon, d.Color, d.Kind))],
            check.Role.Grants(Permission.Comment),
            await TagCountsAsync(db, orgId, ct),
            await DocOrgShareEndpoints.SharedWithAsync(db, orgId, check.Role, ct)));
    }

    internal static async Task<IResult> CreateAsync(
        Guid orgId, CreateDocRequest request, AccessService access, CurrentUser currentUser, InklayerDbContext db, DocIndexer indexer, TimeProvider clock,
        FeatureSwitches features, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        if (Validate(request.Folder, request.Title, out var folder, out var title) is { } invalid)
        {
            return invalid;
        }

        var kind = string.IsNullOrEmpty(request.Kind) ? DocKinds.Doc : request.Kind;
        if (!DocKinds.IsValid(kind))
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]> { ["kind"] = ["A doc's kind is \"doc\", \"board\", \"kanban\" or \"site\"."] });
        }

        if (kind == DocKinds.Board && !await features.IsEnabledAsync(Feature.Boards, ct))
        {
            return FeatureSwitchExtensions.TurnedOff(Feature.Boards);
        }

        if (kind == DocKinds.Kanban && !await features.IsEnabledAsync(Feature.Kanban, ct))
        {
            return FeatureSwitchExtensions.TurnedOff(Feature.Kanban);
        }

        if (kind == DocKinds.Site && !await features.IsEnabledAsync(Feature.Sites, ct))
        {
            return FeatureSwitchExtensions.TurnedOff(Feature.Sites);
        }

        var prefix = request.KeyPrefix?.Trim().ToUpperInvariant();
        if (kind == DocKinds.Kanban && prefix is { Length: > 0 } && !KanbanBoard.IsValidPrefix(prefix))
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
            {
                ["keyPrefix"] = ["A key prefix is 2 to 10 capital letters or digits, starting with a letter."],
            });
        }

        if (kind == DocKinds.Kanban && prefix is { Length: > 0 } && await db.KanbanBoards.AnyAsync(k => k.OrganizationId == orgId && k.KeyPrefix == prefix, ct))
        {
            return TypedResults.Conflict(new { title = $"Another kanban in this organisation already uses {prefix}." });
        }

        if (await db.Docs.AnyAsync(d => d.OrganizationId == orgId && d.DeletedAt == null && d.PathKey == DocPaths.Key(folder, title), ct))
        {
            return Taken(folder, title);
        }

        var userId = currentUser.Id!.Value;
        var now = clock.GetUtcNow().UtcDateTime;
        var doc = new Doc { OrganizationId = orgId, Kind = kind, CreatedByUserId = userId, CreatedAt = now, UpdatedByUserId = userId, UpdatedAt = now };
        doc.Place(folder, title);
        if (kind == DocKinds.Kanban)
        {
            doc.State = Kanban.KanbanDoc.InitialState();
            doc.Content = "## To do\n\n## In progress\n\n## Done\n";
        }

        var site = kind == DocKinds.Site ? new HostedSite { DocId = doc.Id, OrganizationId = orgId, Slug = HostedSite.NewSlug() } : null;
        if (site is not null)
        {
            doc.Content = Sites.SiteEndpoints.Summary(site, null);
        }

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        db.Docs.Add(doc);
        db.DocRevisions.Add(Revision(doc, DocActions.Created, userId, now));
        if (kind == DocKinds.Kanban)
        {
            db.KanbanBoards.Add(new KanbanBoard
            {
                DocId = doc.Id, OrganizationId = orgId,
                KeyPrefix = prefix is { Length: > 0 } ? prefix : await Kanban.KanbanEndpoints.FreePrefixAsync(db, orgId, KanbanBoard.PrefixFrom(title), ct),
            });
        }

        if (site is not null)
        {
            db.HostedSites.Add(site);
        }

        await db.SaveChangesAsync(ct);
        await indexer.IndexDocAsync(doc, ct);
        await indexer.RelinkAsync(orgId, [doc.PathKey, doc.TitleKey], ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return TypedResults.Created($"/api/docs/{doc.Id}", new DocSummaryResponse(doc.Id, doc.Folder, doc.Title, doc.UpdatedAt, [], Kind: doc.Kind));
    }

    /* ------------------------------------------------------------------ one doc */

    internal static async Task<IResult> GetAsync(Guid docId, AccessService access, CurrentUser currentUser, InklayerDbContext db, CancellationToken ct)
    {
        var doc = await db.Docs.AsNoTracking().SingleOrDefaultAsync(d => d.Id == docId && d.DeletedAt == null, ct);
        if (doc is null)
        {
            return TypedResults.NotFound();
        }

        var check = await access.CheckDocAsync(doc.Id, Permission.View, ct);
        return check.IsAllowed ? TypedResults.Ok(await ResponseAsync(doc, check.Access!, currentUser, db, ct)) : check.Denied!;
    }

    internal static async Task<IResult> UpdateAsync(
        Guid docId, UpdateDocRequest request, AccessService access, CurrentUser currentUser, InklayerDbContext db, DocIndexer indexer, TimeProvider clock, CancellationToken ct)
    {
        var doc = await db.Docs.SingleOrDefaultAsync(d => d.Id == docId && d.DeletedAt == null, ct);
        if (doc is null)
        {
            return TypedResults.NotFound();
        }

        var check = await access.CheckDocHomeAsync(doc.Id, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        if (request.Version != doc.Version)
        {
            return Conflict("Someone else renamed or moved this doc. Reload to see the change.");
        }

        if (Validate(request.Folder ?? doc.Folder, request.Title ?? doc.Title, out var folder, out var title) is { } invalid)
        {
            return invalid;
        }

        var newKey = DocPaths.Key(folder, title);
        if (newKey != doc.PathKey && await db.Docs.AnyAsync(d => d.OrganizationId == doc.OrganizationId && d.DeletedAt == null && d.PathKey == newKey && d.Id != doc.Id, ct))
        {
            return Taken(folder, title);
        }

        var (oldPathKey, oldTitleKey) = (doc.PathKey, doc.TitleKey);
        var renamed = !string.Equals(title, doc.Title, StringComparison.Ordinal);
        var moved = !string.Equals(folder, doc.Folder, StringComparison.Ordinal);
        if (!renamed && !moved)
        {
            return TypedResults.Ok(new DocChangedResponse(await ResponseAsync(doc, check.Access!, currentUser, db, ct), []));
        }

        // Docs that link the old name, found before the links are resolved again.
        var relink = await db.DocLinks.Where(l => l.TargetDocId == doc.Id && l.SourceDocId != null && l.SourceDocId != doc.Id)
            .Select(l => l.SourceDocId!.Value).Distinct().ToListAsync(ct);

        var userId = currentUser.Id!.Value;
        var now = clock.GetUtcNow().UtcDateTime;
        doc.Place(folder, title);
        doc.Version++;
        doc.UpdatedAt = now;
        doc.UpdatedByUserId = userId;
        db.DocRevisions.Add(Revision(doc, renamed ? DocActions.Renamed : DocActions.Moved, userId, now));

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict("Someone else renamed or moved this doc. Reload to see the change.");
        }

        await indexer.IndexDocAsync(doc, ct);
        await RewriteCommentsAsync(db, indexer, [new DocMove(doc.Id, oldPathKey, oldTitleKey, doc.Folder, doc.Title)], userId, now, ct);
        await indexer.RelinkAsync(doc.OrganizationId, [oldPathKey, oldTitleKey, doc.PathKey, doc.TitleKey], ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return TypedResults.Ok(new DocChangedResponse(await ResponseAsync(doc, check.Access!, currentUser, db, ct), relink));
    }

    /// <summary>
    /// Sets how the doc looks in the graph and lists. It isn't a change to the doc itself: no new version or revision, and
    /// no conflict check, so it never gets in the way of someone renaming the doc at the same time.
    /// </summary>
    internal static async Task<IResult> SetAppearanceAsync(
        Guid docId, DocAppearanceRequest request, AccessService access, CurrentUser currentUser, InklayerDbContext db, CancellationToken ct)
    {
        var doc = await db.Docs.SingleOrDefaultAsync(d => d.Id == docId && d.DeletedAt == null, ct);
        if (doc is null)
        {
            return TypedResults.NotFound();
        }

        var check = await access.CheckDocHomeAsync(doc.Id, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        var icon = DocAppearance.NormalizeIcon(request.Icon, out var iconError);
        var color = DocAppearance.NormalizeColor(request.Color, out var colorError);
        if (iconError is not null || colorError is not null)
        {
            return iconError is not null ? Invalid("icon", iconError) : Invalid("color", colorError!);
        }

        // Only these two columns: the doc's text and version are left alone.
        await db.Docs.Where(d => d.Id == doc.Id).ExecuteUpdateAsync(u => u.SetProperty(d => d.Icon, icon).SetProperty(d => d.Color, color), ct);
        doc.Icon = icon;
        doc.Color = color;
        return TypedResults.Ok(await ResponseAsync(doc, check.Access!, currentUser, db, ct));
    }

    internal static async Task<IResult> DeleteAsync(
        Guid docId, int version, AccessService access, CurrentUser currentUser, InklayerDbContext db, DocIndexer indexer, DocEditBuffer edits, TimeProvider clock,
        CancellationToken ct)
    {
        // Save what was typed just before, so restoring it brings back every word.
        await edits.FlushAsync(ct);
        var doc = await db.Docs.SingleOrDefaultAsync(d => d.Id == docId && d.DeletedAt == null, ct);
        if (doc is null)
        {
            return TypedResults.NotFound();
        }

        var check = await access.CheckDocHomeAsync(doc.Id, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        if (version != doc.Version)
        {
            return Conflict("Someone else changed this doc. Reload and try again.");
        }

        var userId = currentUser.Id!.Value;
        var now = clock.GetUtcNow().UtcDateTime;
        doc.DeletedAt = now;
        doc.Version++;
        doc.UpdatedAt = now;
        doc.UpdatedByUserId = userId;
        db.DocRevisions.Add(Revision(doc, DocActions.Deleted, userId, now));

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.SaveChangesAsync(ct);
        await indexer.IndexDocAsync(doc, ct);
        await indexer.RelinkAsync(doc.OrganizationId, [doc.PathKey, doc.TitleKey], ct);

        // Its live edits since the last snapshot are kept with it, for a restore.
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return TypedResults.NoContent();
    }

    /// <summary>Docs that can be restored, newest deletion first.</summary>
    private const int DeletedListLimit = 200;

    internal static async Task<IResult> DeletedAsync(Guid orgId, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.View, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        var rows = await db.Docs.AsNoTracking().Where(d => d.OrganizationId == orgId && d.DeletedAt != null)
            .OrderByDescending(d => d.DeletedAt).Take(DeletedListLimit)
            .Select(d => new { d.Id, d.Folder, d.Title, DeletedAt = d.DeletedAt!.Value, d.UpdatedByUserId, d.Icon, d.Color }).ToListAsync(ct);
        var actors = await ActorsAsync(db, rows.Select(r => r.UpdatedByUserId), ct);
        return TypedResults.Ok(rows.Select(r => new DeletedDocResponse(r.Id, r.Folder, r.Title, r.DeletedAt, actors[r.UpdatedByUserId], r.Icon, r.Color)).ToList());
    }

    internal static async Task<IResult> RestoreAsync(
        Guid docId, AccessService access, CurrentUser currentUser, InklayerDbContext db, DocIndexer indexer, TimeProvider clock, CancellationToken ct)
    {
        var doc = await db.Docs.SingleOrDefaultAsync(d => d.Id == docId && d.DeletedAt != null, ct);
        if (doc is null)
        {
            return TypedResults.NotFound();
        }

        var check = await access.CheckOrganizationAsync(doc.OrganizationId, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        if (await db.Docs.AnyAsync(d => d.OrganizationId == doc.OrganizationId && d.DeletedAt == null && d.PathKey == doc.PathKey, ct))
        {
            return TypedResults.Problem(statusCode: StatusCodes.Status409Conflict,
                title: (doc.Folder.Length > 0 ? $"There's a doc called \"{doc.Title}\" in {doc.Folder} again." : $"There's a doc called \"{doc.Title}\" again.")
                    + " Rename or move that one, then restore this.");
        }

        var userId = currentUser.Id!.Value;
        var now = clock.GetUtcNow().UtcDateTime;
        doc.DeletedAt = null;
        doc.Version++;
        doc.UpdatedAt = now;
        doc.UpdatedByUserId = userId;
        db.DocRevisions.Add(Revision(doc, DocActions.Restored, userId, now));

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.SaveChangesAsync(ct);
        await indexer.IndexDocAsync(doc, ct);
        await indexer.RelinkAsync(doc.OrganizationId, [doc.PathKey, doc.TitleKey], ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        var tags = await db.DocTags.AsNoTracking().Where(t => t.DocId == doc.Id).Select(t => t.Tag).OrderBy(t => t).ToListAsync(ct);
        return TypedResults.Ok(new DocSummaryResponse(doc.Id, doc.Folder, doc.Title, doc.UpdatedAt, tags, doc.Icon, doc.Color, doc.Kind));
    }

    internal static async Task<IResult> HistoryAsync(Guid docId, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        if (await ReadableDocAsync(docId, access, db, ct) is { } denied)
        {
            return denied;
        }

        // Without the text and board state: only the list.
        var rows = await db.DocRevisions.AsNoTracking().Where(r => r.DocId == docId).OrderByDescending(r => r.OccurredAt).Take(200)
            .Select(r => new { r.Id, r.Version, r.Action, r.ActorUserId, r.OccurredAt, r.Folder, r.Title }).ToListAsync(ct);
        var actors = await ActorsAsync(db, rows.Select(r => r.ActorUserId), ct);
        return TypedResults.Ok(rows.Select(r => new DocRevisionResponse(r.Id, r.Version, r.Action, actors[r.ActorUserId], r.OccurredAt, r.Folder, r.Title)).ToList());
    }

    private static async Task<IResult> RevisionAsync(Guid docId, Guid revisionId, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        if (await ReadableDocAsync(docId, access, db, ct) is { } denied)
        {
            return denied;
        }

        var r = await db.DocRevisions.AsNoTracking().SingleOrDefaultAsync(r => r.DocId == docId && r.Id == revisionId, ct);
        if (r is null)
        {
            return TypedResults.NotFound();
        }

        var actors = await ActorsAsync(db, [r.ActorUserId], ct);
        return TypedResults.Ok(new DocRevisionContentResponse(r.Id, r.Version, r.Action, actors[r.ActorUserId], r.OccurredAt, r.Folder, r.Title, r.Content, r.State));
    }

    /* ------------------------------------------------------------------ folders */

    private static async Task<IResult> CreateFolderAsync(Guid orgId, FolderRequest request, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        if (DocPaths.NormalizeFolder(request.Path, out var error) is not { Length: > 0 } path)
        {
            return Invalid("path", error ?? "A folder name is required.");
        }

        if (!(await FoldersAsync(db, orgId, ct)).Contains(path, StringComparer.OrdinalIgnoreCase))
        {
            db.DocFolders.Add(new DocFolder { OrganizationId = orgId, Path = path, PathKey = path.ToLowerInvariant() });
            await db.SaveChangesAsync(ct);
        }

        return TypedResults.Created($"/api/orgs/{orgId}/docs", new DocFolderResponse(path));
    }

    /// <summary>Docs loaded at a time when a folder moves.</summary>
    private const int MoveBatchSize = 20;

    private static async Task<IResult> MoveFolderAsync(
        Guid orgId, MoveFolderRequest request, AccessService access, CurrentUser currentUser, InklayerDbContext db, DocIndexer indexer, TimeProvider clock, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        if (DocPaths.NormalizeFolder(request.From, out _) is not { Length: > 0 } from)
        {
            return Invalid("from", "Which folder?");
        }

        if (DocPaths.NormalizeFolder(request.To, out var error) is not { Length: > 0 } to)
        {
            return Invalid("to", error ?? "A folder name is required.");
        }

        if (DocPaths.IsWithin(to, from) && !to.Equals(from, StringComparison.OrdinalIgnoreCase))
        {
            return Invalid("to", "A folder can't go inside itself.");
        }

        // Only where each doc is, for the whole organisation: its text and editing state (up to a few MB a doc) are
        // loaded just for the docs that move, a batch at a time, so a big organisation can't run the server out of memory.
        var all = await db.Docs.AsNoTracking().Where(d => d.OrganizationId == orgId && d.DeletedAt == null)
            .Select(d => new { d.Id, d.Folder, d.Title, d.PathKey }).ToListAsync(ct);
        var moving = all.Where(d => DocPaths.IsWithin(d.Folder, from)).ToList();
        var renamedFolder = (string f) => to + f[from.Length..];
        var movingIds = moving.Select(d => d.Id).ToHashSet();
        foreach (var doc in moving)
        {
            var key = DocPaths.Key(renamedFolder(doc.Folder), doc.Title);
            if (all.Any(o => o.PathKey == key && !movingIds.Contains(o.Id)))
            {
                return Taken(renamedFolder(doc.Folder), doc.Title);
            }
        }

        var userId = currentUser.Id!.Value;
        var now = clock.GetUtcNow().UtcDateTime;
        var keys = new List<string>();
        var moves = new List<DocMove>();
        var relink = new HashSet<Guid>();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        foreach (var batch in moving.Select(d => d.Id).Chunk(MoveBatchSize))
        {
            foreach (var doc in await db.Docs.Where(d => batch.Contains(d.Id)).ToListAsync(ct))
            {
                keys.Add(doc.PathKey);
                relink.UnionWith(await db.DocLinks.Where(l => l.TargetDocId == doc.Id && l.SourceDocId != null && !movingIds.Contains(l.SourceDocId.Value))
                    .Select(l => l.SourceDocId!.Value).ToListAsync(ct));
                var oldPathKey = doc.PathKey;
                doc.Place(renamedFolder(doc.Folder), doc.Title);
                moves.Add(new DocMove(doc.Id, oldPathKey, doc.TitleKey, doc.Folder, doc.Title));
                doc.Version++;
                doc.UpdatedAt = now;
                doc.UpdatedByUserId = userId;
                keys.Add(doc.PathKey);
                db.DocRevisions.Add(Revision(doc, DocActions.Moved, userId, now));
            }

            // Saved within the transaction, then let go of.
            await db.SaveChangesAsync(ct);
            db.ChangeTracker.Clear();
        }

        var folderRows = await db.DocFolders.Where(f => f.OrganizationId == orgId).ToListAsync(ct);
        foreach (var row in folderRows.Where(f => DocPaths.IsWithin(f.Path, from)))
        {
            row.Path = renamedFolder(row.Path);
            row.PathKey = row.Path.ToLowerInvariant();
        }

        // Keep the folder even if it has no docs.
        if (!folderRows.Any(f => string.Equals(f.Path, to, StringComparison.OrdinalIgnoreCase)))
        {
            db.DocFolders.Add(new DocFolder { OrganizationId = orgId, Path = to, PathKey = to.ToLowerInvariant() });
        }

        foreach (var duplicate in folderRows.GroupBy(f => f.PathKey).SelectMany(g => g.Skip(1)))
        {
            db.DocFolders.Remove(duplicate);
        }

        await db.SaveChangesAsync(ct);
        await RewriteCommentsAsync(db, indexer, moves, userId, now, ct);
        await indexer.RelinkAsync(orgId, keys, ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return TypedResults.Ok(new DocFolderMovedResponse(relink));
    }

    private static async Task<IResult> DeleteFolderAsync(Guid orgId, string path, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        if (DocPaths.NormalizeFolder(path, out _) is not { Length: > 0 } folder)
        {
            return Invalid("path", "Which folder?");
        }

        var docFolders = await db.Docs.Where(d => d.OrganizationId == orgId && d.DeletedAt == null).Select(d => d.Folder).Distinct().ToListAsync(ct);
        if (docFolders.Any(f => DocPaths.IsWithin(f, folder)))
        {
            return TypedResults.Problem(statusCode: StatusCodes.Status409Conflict, title: "Only empty folders can be deleted. Move or delete its docs first.");
        }

        var rows = await db.DocFolders.Where(f => f.OrganizationId == orgId).ToListAsync(ct);
        db.DocFolders.RemoveRange(rows.Where(f => DocPaths.IsWithin(f.Path, folder)));
        await db.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    /* ------------------------------------------------------------------ finding docs */

    internal static async Task<IResult> SearchAsync(Guid orgId, string? q, AccessService access, InklayerDbContext db, DocIndexer indexer, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.View, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        var hits = await indexer.SearchAsync(orgId, q ?? "", 30, ct);
        var ids = hits.Select(h => h.DocId).ToList();
        var docs = await db.Docs.AsNoTracking().Where(d => ids.Contains(d.Id) && d.DeletedAt == null).ToDictionaryAsync(d => d.Id, ct);
        return TypedResults.Ok(hits.Where(h => docs.ContainsKey(h.DocId))
            .Select(h => new DocSearchResultResponse(h.DocId, docs[h.DocId].Folder, docs[h.DocId].Title, h.Snippet)).ToList());
    }

    private static async Task<IResult> LookupAsync(Guid orgId, string? q, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.View, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        var term = (q ?? "").Trim().ToLowerInvariant();
        var docs = await db.Docs.AsNoTracking()
            .Where(d => d.OrganizationId == orgId && d.DeletedAt == null && (term.Length == 0 || d.TitleKey.Contains(term)))
            .Select(d => new { d.Id, d.Folder, d.Title, d.TitleKey, d.UpdatedAt, d.Icon, d.Color, d.Kind })
            .ToListAsync(ct);
        return TypedResults.Ok(docs
            .OrderBy(d => d.TitleKey.StartsWith(term, StringComparison.Ordinal) ? 0 : 1)
            .ThenByDescending(d => d.UpdatedAt)
            .Take(10)
            .Select(d => new DocSummaryResponse(d.Id, d.Folder, d.Title, d.UpdatedAt, [], d.Icon, d.Color, d.Kind))
            .ToList());
    }

    internal static async Task<IResult> TagsAsync(Guid orgId, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.View, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        return TypedResults.Ok(await TagCountsAsync(db, orgId, ct));
    }

    /// <summary>Every tag in use in the organisation's docs, most used first, with its icon and colour.</summary>
    private static async Task<List<DocTagCountResponse>> TagCountsAsync(InklayerDbContext db, Guid orgId, CancellationToken ct)
    {
        var counts = await db.DocTags.AsNoTracking().Where(t => t.OrganizationId == orgId).GroupBy(t => t.Tag)
            .Select(g => new { Tag = g.Key, Count = g.Count() }).ToListAsync(ct);
        var styles = await db.DocTagStyles.AsNoTracking().Where(l => l.OrganizationId == orgId).ToDictionaryAsync(l => l.Tag, ct);
        return [.. counts
            .Select(c => styles.TryGetValue(c.Tag, out var style)
                ? new DocTagCountResponse(c.Tag, c.Count, style.Icon, style.Color)
                : new DocTagCountResponse(c.Tag, c.Count))
            .OrderByDescending(t => t.Count).ThenBy(t => t.Tag, StringComparer.Ordinal)];
    }

    /// <summary>
    /// Sets a tag's icon and colour, for the whole organisation. The tag doesn't have to be in use yet (someone may be
    /// about to add it). Both empty removes the style.
    /// </summary>
    internal static async Task<IResult> SetTagStyleAsync(Guid orgId, string tag, DocAppearanceRequest request, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.Comment, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        var name = DocAppearance.NormalizeTag(tag, out var tagError);
        var icon = DocAppearance.NormalizeIcon(request.Icon, out var iconError);
        var color = DocAppearance.NormalizeColor(request.Color, out var colorError);
        if (tagError is not null || iconError is not null || colorError is not null)
        {
            return tagError is not null ? Invalid("tag", tagError) : iconError is not null ? Invalid("icon", iconError) : Invalid("color", colorError!);
        }

        var style = await db.DocTagStyles.SingleOrDefaultAsync(l => l.OrganizationId == orgId && l.Tag == name, ct);
        if (icon is null && color is null)
        {
            if (style is not null)
            {
                db.DocTagStyles.Remove(style);
            }
        }
        else
        {
            if (style is null)
            {
                style = new DocTagStyle { OrganizationId = orgId, Tag = name! };
                db.DocTagStyles.Add(style);
            }

            style.Icon = icon;
            style.Color = color;
        }

        await db.SaveChangesAsync(ct);
        var count = await db.DocTags.CountAsync(t => t.OrganizationId == orgId && t.Tag == name, ct);
        return TypedResults.Ok(new DocTagCountResponse(name!, count, icon, color));
    }

    /// <summary>The most comments shown around one hosted site in the graph (the newest).</summary>
    internal const int MaxSiteComments = 200;

    private static async Task<IResult> GraphAsync(Guid orgId, AccessService access, CurrentUser currentUser, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckOrganizationAsync(orgId, Permission.View, ct);
        if (!check.IsAllowed)
        {
            return check.Denied!;
        }

        var docs = await db.Docs.AsNoTracking().Where(d => d.OrganizationId == orgId && d.DeletedAt == null)
            .Select(d => new { d.Id, d.Title, d.Folder, d.Icon, d.Color, d.Kind }).ToListAsync(ct);
        var links = await db.DocLinks.AsNoTracking().Where(l => l.OrganizationId == orgId).ToListAsync(ct);

        // Comments only appear if the caller can see them.
        var visibleProjects = (await LiveEndpoints.VisibleProjectsAsync(currentUser, db, ct) ?? []).Select(v => v.Project.Id).ToHashSet();
        var commentIds = links.Select(l => l.SourceAnnotationId ?? l.TargetAnnotationId).OfType<Guid>().Distinct().ToList();

        // Hosted sites link to the comments left on their pages (comments are kept by page address, which has the site's slug).
        var siteDocs = docs.Where(d => d.Kind == DocKinds.Site).Select(d => d.Id).ToList();
        var sites = siteDocs.Count == 0 ? [] : await db.HostedSites.AsNoTracking().Where(s => siteDocs.Contains(s.DocId)).Select(s => new { s.DocId, s.Slug }).ToListAsync(ct);
        var siteComments = new List<(Guid DocId, Guid AnnotationId)>();
        foreach (var site in sites)
        {
            var path = "/sites/" + site.Slug;
            siteComments.AddRange((await db.Annotations.AsNoTracking()
                .Where(a => a.OrganizationId == orgId && a.DeletedAt == null && a.PageUrl.Contains(path) && visibleProjects.Contains(a.ProjectId))
                .OrderByDescending(a => a.CreatedAt).Take(MaxSiteComments).Select(a => new { a.Id, a.PageUrl }).ToListAsync(ct))
                .Where(a => Sites.SiteEndpoints.SlugInUrl().Match(a.PageUrl) is { Success: true } m && m.Groups[1].Value == site.Slug)
                .Select(a => (site.DocId, a.Id)));
        }

        commentIds = [.. commentIds.Union(siteComments.Select(c => c.AnnotationId))];
        var comments = await db.Annotations.AsNoTracking()
            .Where(a => commentIds.Contains(a.Id) && a.DeletedAt == null && a.OrganizationId == orgId)
            .Select(a => new { a.Id, a.Body, a.ProjectId }).ToListAsync(ct);
        comments = [.. comments.Where(c => visibleProjects.Contains(c.ProjectId))];

        var nodes = docs.Select(d => new DocGraphNode(
                $"d:{d.Id}", "doc", d.Title, d.Id, null, d.Folder, d.Icon, d.Color, d.Kind == DocKinds.Board, d.Kind == DocKinds.Kanban, d.Kind == DocKinds.Site))
            .Concat(comments.Select(c => new DocGraphNode($"c:{c.Id}", "comment", Preview(c.Body, 60), null, c.Id, null)))
            .ToList();
        var ids = nodes.Select(n => n.Id).ToHashSet(StringComparer.Ordinal);
        var edges = links
            .Select(l => new DocGraphEdge(
                l.SourceDocId is { } sd ? $"d:{sd}" : $"c:{l.SourceAnnotationId}",
                l.TargetDocId is { } td ? $"d:{td}" : l.TargetAnnotationId is { } ta ? $"c:{ta}" : ""))
            .Concat(siteComments.Select(c => new DocGraphEdge($"d:{c.DocId}", $"c:{c.AnnotationId}")))
            .Where(e => ids.Contains(e.Source) && ids.Contains(e.Target) && e.Source != e.Target)
            .Distinct()
            .ToList();
        return TypedResults.Ok(new DocGraphResponse(nodes, edges));
    }

    /* ------------------------------------------------------------------ helpers */

    private sealed record DocMove(Guid DocId, string OldPathKey, string OldTitleKey, string NewFolder, string NewTitle);

    /// <summary>
    /// After docs were renamed or moved: rewrites the [[links]] in page comments that pointed at them, so they still do.
    /// (Links in docs are rewritten by the client, through live editing.) Call before the links are resolved again.
    /// </summary>
    private static async Task RewriteCommentsAsync(InklayerDbContext db, DocIndexer indexer, IReadOnlyList<DocMove> moves, Guid userId, DateTime now, CancellationToken ct)
    {
        var docIds = moves.Select(m => m.DocId).ToList();
        var annotationIds = await db.DocLinks
            .Where(l => l.SourceAnnotationId != null && l.TargetDocId != null && docIds.Contains(l.TargetDocId.Value))
            .Select(l => l.SourceAnnotationId!.Value).Distinct().ToListAsync(ct);
        if (annotationIds.Count == 0)
        {
            return;
        }

        var byPath = moves.ToDictionary(m => m.OldPathKey, StringComparer.Ordinal);
        var byTitle = moves.Where(m => !string.Equals(m.OldTitleKey, m.NewTitle, StringComparison.OrdinalIgnoreCase)).GroupBy(m => m.OldTitleKey).ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
        var annotations = await db.Annotations.Where(a => annotationIds.Contains(a.Id) && a.DeletedAt == null).ToListAsync(ct);
        var changed = new List<Domain.Annotations.Annotation>();
        foreach (var annotation in annotations)
        {
            var body = DocMarkdown.RewriteLinks(annotation.Body, link => link.Key!.Contains('/', StringComparison.Ordinal)
                ? byPath.TryGetValue(link.Key, out var moved) ? (moved.NewFolder.Length > 0 ? $"{moved.NewFolder}/{moved.NewTitle}" : moved.NewTitle) : null
                : byTitle.TryGetValue(link.Key, out var renamed) ? renamed.NewTitle : null);
            if (body == annotation.Body)
            {
                continue;
            }

            annotation.Body = body;
            annotation.Version++;
            annotation.UpdatedAt = now;
            db.AnnotationRevisions.Add(Annotations.AnnotationEndpoints.Revision(annotation, Domain.Annotations.AnnotationActions.Updated, userId, now));
            changed.Add(annotation);
        }

        await db.SaveChangesAsync(ct);
        foreach (var annotation in changed)
        {
            await indexer.IndexCommentAsync(annotation, ct);
        }
    }

    internal static async Task<DocResponse> ResponseAsync(Doc doc, DocRole access, CurrentUser currentUser, InklayerDbContext db, CancellationToken ct)
    {
        var role = access.Role;
        var tags = await db.DocTags.AsNoTracking().Where(t => t.DocId == doc.Id).Select(t => t.Tag).OrderBy(t => t).ToListAsync(ct);

        var incoming = await db.DocLinks.AsNoTracking().Where(l => l.TargetDocId == doc.Id).ToListAsync(ct);
        var sourceDocIds = incoming.Select(l => l.SourceDocId).OfType<Guid>().Where(id => id != doc.Id).Distinct().ToList();

        // Someone who has the doc through a share sees only the docs around it that they can open themselves.
        HashSet<Guid>? visible = null;
        if (!access.IsHome)
        {
            var outgoingIds = await db.DocLinks.AsNoTracking().Where(l => l.SourceDocId == doc.Id && l.TargetDocId != null).Select(l => l.TargetDocId!.Value).ToListAsync(ct);
            visible = await DocAccess.VisibleAsync(db, currentUser.Id!.Value, [.. sourceDocIds.Concat(outgoingIds).Distinct()], ct);
            sourceDocIds = [.. sourceDocIds.Where(visible.Contains)];
        }
        var backlinks = await db.Docs.AsNoTracking().Where(d => sourceDocIds.Contains(d.Id) && d.DeletedAt == null)
            .OrderBy(d => d.Title).Select(d => new DocSummaryResponse(d.Id, d.Folder, d.Title, d.UpdatedAt, new List<string>(), d.Icon, d.Color, d.Kind)).ToListAsync(ct);

        var sourceCommentIds = incoming.Select(l => l.SourceAnnotationId).OfType<Guid>().Distinct().ToList();
        var commentBacklinks = await CommentsAsync(sourceCommentIds, currentUser, db, ct);

        var outgoing = await db.DocLinks.AsNoTracking().Where(l => l.SourceDocId == doc.Id).ToListAsync(ct);
        var targetIds = outgoing.Select(l => l.TargetDocId).OfType<Guid>().Where(id => visible is null || visible.Contains(id)).ToList();
        var targets = await db.Docs.AsNoTracking().Where(d => targetIds.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);
        var links = outgoing.Where(l => l.TargetAnnotationId is null)
            .Select(l => l.TargetDocId is { } id && targets.TryGetValue(id, out var t)
                ? new DocLinkResponse(l.Text, id, t.Title, t.Folder)
                : new DocLinkResponse(l.Text, null, null, null))
            .ToList();
        var commentLinks = outgoing.Select(l => l.TargetAnnotationId).OfType<Guid>().Distinct().ToList();

        var updatedBy = await db.Users.AsNoTracking().Where(u => u.Id == doc.UpdatedByUserId).Select(u => new DocActor(u.Id, u.PreferredName ?? u.DisplayName, u.DisplayName)).SingleOrDefaultAsync(ct);
        var canManage = access.HomeRole is { } home && home.Grants(Permission.Comment);
        return new DocResponse(doc.Id, doc.OrganizationId, doc.Folder, doc.Title, doc.Version, doc.CreatedAt, doc.UpdatedAt, updatedBy,
            role.Grants(Permission.Comment), tags, backlinks, commentBacklinks, links, commentLinks,
            await Notifications.MentionedPeople.ForAsync(db, [doc.Content], ct), doc.Icon, doc.Color,
            canManage,
            access.IsHome ? null : await db.Organizations.AsNoTracking().Where(o => o.Id == doc.OrganizationId).Select(o => new DocOrganizationResponse(o.Id, o.Name)).SingleAsync(ct),
            access.IsHome ? await DocOrgShareEndpoints.SharesAsync(db, doc.Id, ct) : null,
            doc.Kind);
    }

    /// <summary>The comments, among <paramref name="ids"/>, that the caller can see.</summary>
    internal static async Task<List<DocCommentLinkResponse>> CommentsAsync(IReadOnlyCollection<Guid> ids, CurrentUser currentUser, InklayerDbContext db, CancellationToken ct)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        var visible = (await LiveEndpoints.VisibleProjectsAsync(currentUser, db, ct) ?? []).ToDictionary(v => v.Project.Id, v => v.Project.Name);
        var comments = await db.Annotations.AsNoTracking().Where(a => ids.Contains(a.Id) && a.DeletedAt == null).ToListAsync(ct);
        comments = [.. comments.Where(a => visible.ContainsKey(a.ProjectId)).OrderByDescending(a => a.CreatedAt)];
        var authors = await ActorsAsync(db, comments.Select(a => a.AuthorUserId), ct);
        return [.. comments.Select(a => new DocCommentLinkResponse(
            a.Id, a.ProjectId, visible[a.ProjectId], a.PageUrl, Preview(a.Body, 280), a.Status.ToString(), authors[a.AuthorUserId]))];
    }

    internal static DocRevision Revision(Doc doc, string action, Guid actorUserId, DateTime now) => new()
    {
        DocId = doc.Id, OrganizationId = doc.OrganizationId, Version = doc.Version, Action = action, ActorUserId = actorUserId,
        OccurredAt = now, Folder = doc.Folder, Title = doc.Title, Content = doc.Content,
        State = DocKinds.HasCards(doc.Kind) ? doc.State : null,
    };

    internal static async Task<Dictionary<Guid, DocActor>> ActorsAsync(InklayerDbContext db, IEnumerable<Guid> ids, CancellationToken ct)
    {
        var distinct = ids.Distinct().ToList();
        var found = await db.Users.AsNoTracking().Where(u => distinct.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => new DocActor(u.Id, u.PreferredName ?? u.DisplayName, u.DisplayName), ct);
        foreach (var id in distinct.Where(id => !found.ContainsKey(id)))
        {
            found[id] = new DocActor(id, "Unknown");
        }

        return found;
    }

    private static async Task<IResult?> ReadableDocAsync(Guid docId, AccessService access, InklayerDbContext db, CancellationToken ct)
    {
        var check = await access.CheckDocAsync(docId, Permission.View, ct, includeDeleted: true);
        return check.IsAllowed ? null : check.Denied;
    }

    private static async Task<Dictionary<Guid, List<string>>> TagsByDocAsync(InklayerDbContext db, Guid orgId, CancellationToken ct) =>
        (await db.DocTags.AsNoTracking().Where(t => t.OrganizationId == orgId).ToListAsync(ct))
            .GroupBy(t => t.DocId).ToDictionary(g => g.Key, g => g.Select(t => t.Tag).Order(StringComparer.Ordinal).ToList());

    /// <summary>Every folder: saved empty ones, and those (and their parents) that contain docs.</summary>
    private static async Task<List<string>> FoldersAsync(InklayerDbContext db, Guid orgId, CancellationToken ct)
    {
        var paths = await db.DocFolders.AsNoTracking().Where(f => f.OrganizationId == orgId).Select(f => f.Path).ToListAsync(ct);
        paths.AddRange(await db.Docs.AsNoTracking().Where(d => d.OrganizationId == orgId && d.DeletedAt == null && d.Folder != "").Select(d => d.Folder).Distinct().ToListAsync(ct));
        var all = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var path in paths)
        {
            var parts = path.Split('/');
            for (var i = 1; i <= parts.Length; i++)
            {
                all.Add(string.Join('/', parts[..i]));
            }
        }

        return [.. all];
    }

    private static IResult? Validate(string? folderInput, string? titleInput, out string folder, out string title)
    {
        folder = DocPaths.NormalizeFolder(folderInput, out var folderError) ?? "";
        title = DocPaths.NormalizeTitle(titleInput, out var titleError) ?? "";
        return titleError is not null ? Invalid("title", titleError) : folderError is not null ? Invalid("folder", folderError) : null;
    }

    private static IResult Invalid(string field, string message) =>
        TypedResults.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });

    private static IResult Taken(string folder, string title) =>
        TypedResults.Problem(statusCode: StatusCodes.Status409Conflict,
            title: folder.Length > 0 ? $"There's already a doc called \"{title}\" in {folder}." : $"There's already a doc called \"{title}\".");

    private static IResult Conflict(string title) => TypedResults.Problem(statusCode: StatusCodes.Status409Conflict, title: title);

    internal static string Preview(string text, int length) => text.Length > length ? text[..length] + "…" : text;
}
