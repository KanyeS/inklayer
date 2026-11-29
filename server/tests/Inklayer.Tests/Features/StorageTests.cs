using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Inklayer.Api.Features.Media;
using Inklayer.Api.Features.Storage;
using Inklayer.Infrastructure.Persistence;
using Inklayer.Tests.Annotations;
using Inklayer.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Inklayer.Tests.Features;

public sealed record StorageUsageDto(long UsedBytes, long? LimitBytes, int Percent, int WarnPercent);

public sealed record StorageCategoryDto(string Id, string Label, long Bytes, int Count, bool Deletable);

public sealed record StorageOverviewDto(StorageUsageDto Usage, long FileBytes, long DatabaseBytes, string Backend, List<StorageCategoryDto> Categories);

public sealed record StorageItemDto(string Id, string Category, string Title, string? Detail, long Size, Guid? AnnotationId, Guid? DocId);

public sealed record StorageItemsDto(List<StorageItemDto> Items, int Total, int? NextOffset);

public sealed record StoragePreviewDto(long BytesFreed, List<StorageItemDto> Items, List<string> Consequences, string ConfirmToken);

public sealed record StorageDeletedDto(int Deleted, long BytesFreed);

public sealed record StorageWarningDto(Guid? OrganizationId, string? OrganizationName, long UsedBytes, long LimitBytes, int Percent);

[Collection(ApiTestGroup.Name)]
public sealed class StorageTests(InklayerApiFactory factory)
{
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52, 1, 2, 3];

    private static byte[] Webm(int size)
    {
        var bytes = new byte[size];
        bytes[0] = 0x1A;
        bytes[1] = 0x45;
        bytes[2] = 0xDF;
        bytes[3] = 0xA3;
        return bytes;
    }

    private static Task<HttpResponseMessage> PutMediaAsync(HttpClient client, Guid comment, string kind, byte[] bytes, string type)
    {
        var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new MediaTypeHeaderValue(type);
        return client.PutAsync(new Uri($"/api/annotations/{comment}/media/{kind}?width=10&height=10", UriKind.Relative), content);
    }

    private static Task<HttpResponseMessage> UploadBoardImageAsync(HttpClient client, Guid boardId, byte[] bytes)
    {
        var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        return client.PostAsync(new Uri($"/api/boards/{boardId}/media", UriKind.Relative), content);
    }

    private sealed record Setup(HttpClient Admin, Guid OrgId, Guid ProjectId, HttpClient Author, Guid CommentId);

    private async Task<Setup> SetUpAsync()
    {
        var admin = await factory.SignInAsAdminAsync();
        var org = await Scenario.CreateOrganizationAsync(admin);
        var project = await Scenario.CreateProjectAsync(admin, org.Id);
        var (author, _) = await Scenario.AddProjectMemberAsync(factory, admin, org.Id, "Commenter");
        return new Setup(admin, org.Id, project.Id, author, await CommentAsync(author, project.Id));
    }

    private static async Task<Guid> CommentAsync(HttpClient author, Guid projectId)
    {
        using var created = await author.PostJsonAsync($"/api/projects/{projectId}/live/annotations", new
        {
            url = $"https://site-{Guid.NewGuid():N}.example/checkout", kind = "Pin", body = "The pay button does nothing",
            anchor = new { element = new { path = new[] { "main > button.pay" }, tag = "button" } }, geometry = new { kind = "Pin", point = new { x = 0.5, y = 0.5 } }, viewportWidth = 1440,
        });
        return (await created.ReadAsync<CommentWithContextDto>(HttpStatusCode.Created)).Id;
    }

    private static async Task<StorageOverviewDto> OverviewAsync(HttpClient client, Guid orgId)
    {
        using var response = await client.GetAsync(new Uri($"/api/orgs/{orgId}/storage", UriKind.Relative));
        return await response.ReadAsync<StorageOverviewDto>();
    }

    private static async Task<StorageItemsDto> ItemsAsync(HttpClient client, string baseUrl, string category)
    {
        using var response = await client.GetAsync(new Uri($"{baseUrl}/items?category={category}", UriKind.Relative));
        return await response.ReadAsync<StorageItemsDto>();
    }

    private static async Task<StoragePreviewDto> PreviewAsync(HttpClient client, string baseUrl, params string[] ids)
    {
        using var response = await client.PostJsonAsync($"{baseUrl}/preview", new { itemIds = ids });
        return await response.ReadAsync<StoragePreviewDto>();
    }

    private string MediaFile(string key) => Path.Combine(Path.GetDirectoryName(factory.DatabasePath)!, "media", key);

    private async Task<T> WithDbAsync<T>(Func<InklayerDbContext, Task<T>> work)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await work(scope.ServiceProvider.GetRequiredService<InklayerDbContext>());
    }

    [Fact]
    public async Task Uploads_are_counted_and_past_an_organisations_cap_they_are_refused_while_docs_still_work()
    {
        var (admin, orgId, _, author, comment) = await SetUpAsync();
        await PutMediaAsync(author, comment, "video", Webm(4000), "video/webm").ExpectAsync(HttpStatusCode.NoContent);

        var overview = await OverviewAsync(admin, orgId);
        var videos = overview.Categories.Single(c => c.Id == "videos");
        Assert.Equal((4000L, 1), (videos.Bytes, videos.Count));
        Assert.Equal(4000, overview.FileBytes);
        Assert.Null(overview.Usage.LimitBytes);

        await admin.PutJsonAsync($"/api/admin/storage/orgs/{orgId}/limit", new { limitBytes = overview.Usage.UsedBytes + 1000 }).ExpectAsync(HttpStatusCode.NoContent);
        Assert.Equal(overview.Usage.UsedBytes + 1000, (await OverviewAsync(admin, orgId)).Usage.LimitBytes);

        using (var refused = await PutMediaAsync(author, comment, "fullpage", [.. Png, .. new byte[2000]], "image/png"))
        {
            Assert.Equal(HttpStatusCode.InsufficientStorage, refused.StatusCode);
            using var problem = JsonDocument.Parse(await refused.Content.ReadAsStringAsync());
            Assert.Equal("Storage is full", problem.RootElement.GetProperty("title").GetString());
            Assert.Contains("Storage page", problem.RootElement.GetProperty("detail").GetString(), StringComparison.Ordinal);
        }

        using var board = await author.PostJsonAsync($"/api/orgs/{orgId}/docs", new { title = $"Board {Guid.NewGuid():N}", kind = "board" });
        var boardId = (await board.ReadAsync<DocSummaryDto>(HttpStatusCode.Created)).Id;
        await UploadBoardImageAsync(author, boardId, [.. Png, .. new byte[2000]]).ExpectAsync(HttpStatusCode.InsufficientStorage);
        await PutMediaAsync(author, comment, "fullpage", Png, "image/png").ExpectAsync(HttpStatusCode.NoContent); // small enough still fits

        // The org's admins are warned; others aren't.
        using (var warnings = await admin.GetAsync(new Uri("/api/storage/warnings", UriKind.Relative)))
        {
            Assert.Contains(await warnings.ReadAsync<List<StorageWarningDto>>(), w => w.OrganizationId == orgId && w.Percent >= 80);
        }

        using (var none = await author.GetAsync(new Uri("/api/storage/warnings", UriKind.Relative)))
        {
            Assert.Empty(await none.ReadAsync<List<StorageWarningDto>>());
        }

        await admin.PutJsonAsync($"/api/admin/storage/orgs/{orgId}/limit", new { limitBytes = (long?)null }).ExpectAsync(HttpStatusCode.NoContent);
        await PutMediaAsync(author, comment, "fullpage", [.. Png, .. new byte[2000]], "image/png").ExpectAsync(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Deleting_a_recording_previews_what_goes_then_removes_the_file_and_its_still()
    {
        var (admin, orgId, _, author, comment) = await SetUpAsync();
        var baseUrl = $"/api/orgs/{orgId}/storage";
        await PutMediaAsync(author, comment, "video", Webm(3000), "video/webm").ExpectAsync(HttpStatusCode.NoContent);
        await PutMediaAsync(author, comment, "thumbnail", Png, "image/png").ExpectAsync(HttpStatusCode.NoContent);
        await PutMediaAsync(author, comment, "fullpage", Png, "image/png").ExpectAsync(HttpStatusCode.NoContent);

        var video = Assert.Single((await ItemsAsync(admin, baseUrl, "videos")).Items);
        Assert.Equal(comment, video.AnnotationId);
        var keys = await WithDbAsync(db => db.StoredObjects.Where(o => o.AnnotationId == comment).ToDictionaryAsync(o => o.Kind, o => o.StorageKey));
        Assert.True(File.Exists(MediaFile(keys["comment.video"])));

        var preview = await PreviewAsync(admin, baseUrl, video.Id);
        Assert.Equal(2, preview.Items.Count); // the recording and its still
        Assert.Equal(3000 + Png.Length, preview.BytesFreed);
        Assert.Contains(preview.Consequences, c => c.Contains("loses its recording", StringComparison.Ordinal));
        Assert.Contains("This can't be undone.", preview.Consequences);
        Assert.True(File.Exists(MediaFile(keys["comment.video"]))); // a preview deletes nothing

        // A token is only good for the selection it was made for.
        var fullpage = Assert.Single((await ItemsAsync(admin, baseUrl, "captures")).Items, i => i.Detail!.StartsWith("Full-page", StringComparison.Ordinal));
        await admin.PostJsonAsync($"{baseUrl}/delete", new { itemIds = new[] { fullpage.Id }, confirmToken = preview.ConfirmToken }).ExpectAsync(HttpStatusCode.Conflict);
        await admin.PostJsonAsync($"{baseUrl}/delete", new { itemIds = new[] { video.Id }, confirmToken = "made-up" }).ExpectAsync(HttpStatusCode.Conflict);

        using (var deleted = await admin.PostJsonAsync($"{baseUrl}/delete", new { itemIds = new[] { video.Id }, confirmToken = preview.ConfirmToken }))
        {
            Assert.Equal(new StorageDeletedDto(2, preview.BytesFreed), await deleted.ReadAsync<StorageDeletedDto>());
        }

        Assert.False(File.Exists(MediaFile(keys["comment.video"])));
        Assert.False(File.Exists(MediaFile(keys["comment.thumbnail"])));
        Assert.True(File.Exists(MediaFile(keys["comment.fullpage"])));
        await author.GetAsync(new Uri($"/api/annotations/{comment}/media/video", UriKind.Relative)).ExpectAsync(HttpStatusCode.NotFound);
        await author.GetAsync(new Uri($"/api/annotations/{comment}/media/fullpage", UriKind.Relative)).ExpectAsync(HttpStatusCode.OK);
        Assert.Empty((await ItemsAsync(admin, baseUrl, "videos")).Items);

        // The same delete again: what it showed is gone.
        await admin.PostJsonAsync($"{baseUrl}/delete", new { itemIds = new[] { video.Id }, confirmToken = preview.ConfirmToken }).ExpectAsync(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task A_preview_is_refused_once_what_it_showed_has_changed()
    {
        var (admin, orgId, _, author, comment) = await SetUpAsync();
        var baseUrl = $"/api/orgs/{orgId}/storage";
        await PutMediaAsync(author, comment, "fullpage", Png, "image/png").ExpectAsync(HttpStatusCode.NoContent);
        var item = Assert.Single((await ItemsAsync(admin, baseUrl, "captures")).Items);
        var preview = await PreviewAsync(admin, baseUrl, item.Id);

        await PutMediaAsync(author, comment, "fullpage", [.. Png, 9, 9], "image/png").ExpectAsync(HttpStatusCode.NoContent); // replaced: a new file
        await admin.PostJsonAsync($"{baseUrl}/delete", new { itemIds = new[] { item.Id }, confirmToken = preview.ConfirmToken }).ExpectAsync(HttpStatusCode.Conflict);
        await author.GetAsync(new Uri($"/api/annotations/{comment}/media/fullpage", UriKind.Relative)).ExpectAsync(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Only_an_organisations_admins_manage_its_storage_and_only_its_own()
    {
        var (admin, orgId, _, author, comment) = await SetUpAsync();
        await PutMediaAsync(author, comment, "fullpage", Png, "image/png").ExpectAsync(HttpStatusCode.NoContent);
        var item = Assert.Single((await ItemsAsync(admin, $"/api/orgs/{orgId}/storage", "captures")).Items);

        var (orgAdmin, _) = await Scenario.AddMemberAsync(factory, admin, orgId, "Admin");
        var (viewer, _) = await Scenario.AddMemberAsync(factory, admin, orgId, "Viewer");
        await OverviewAsync(orgAdmin, orgId);
        await viewer.GetAsync(new Uri($"/api/orgs/{orgId}/storage", UriKind.Relative)).ExpectAsync(HttpStatusCode.Forbidden);
        await author.PostJsonAsync($"/api/orgs/{orgId}/storage/preview", new { itemIds = new[] { item.Id } }).ExpectAsync(HttpStatusCode.Forbidden);
        await orgAdmin.GetAsync(new Uri("/api/admin/storage", UriKind.Relative)).ExpectAsync(HttpStatusCode.Forbidden);

        // Another organisation's admin can't reach this one's files through their own organisation.
        var other = await Scenario.CreateOrganizationAsync(admin);
        var (otherAdmin, _) = await Scenario.AddMemberAsync(factory, admin, other.Id, "Admin");
        await otherAdmin.PostJsonAsync($"/api/orgs/{other.Id}/storage/preview", new { itemIds = new[] { item.Id } }).ExpectAsync(HttpStatusCode.BadRequest);
        Assert.Empty((await ItemsAsync(otherAdmin, $"/api/orgs/{other.Id}/storage", "captures")).Items);
    }

    [Fact]
    public async Task Trimming_history_keeps_the_current_version()
    {
        var (admin, orgId, _, author, _) = await SetUpAsync();
        var baseUrl = $"/api/orgs/{orgId}/storage";
        using var created = await author.PostJsonAsync($"/api/orgs/{orgId}/docs", new { title = "Spec" });
        var doc = await created.ReadAsync<DocSummaryDto>(HttpStatusCode.Created);
        for (var version = 1; version <= 3; version++)
        {
            await author.PatchJsonAsync($"/api/docs/{doc.Id}", new { version, title = $"Spec {version}" }).ExpectAsync(HttpStatusCode.OK);
        }

        var history = Assert.Single((await ItemsAsync(admin, baseUrl, "history")).Items);
        Assert.Equal($"history:{doc.Id}", history.Id);
        var preview = await PreviewAsync(admin, baseUrl, history.Id);
        Assert.Contains(preview.Consequences, c => c.Contains("3 earlier versions can no longer be viewed or restored", StringComparison.Ordinal));
        await admin.PostJsonAsync($"{baseUrl}/delete", new { itemIds = new[] { history.Id }, confirmToken = preview.ConfirmToken }).ExpectAsync(HttpStatusCode.OK);

        using (var versions = await author.GetAsync(new Uri($"/api/docs/{doc.Id}/history", UriKind.Relative)))
        {
            Assert.Single(await versions.ReadAsync<List<JsonElement>>());
        }

        using var current = await author.GetAsync(new Uri($"/api/docs/{doc.Id}", UriKind.Relative));
        Assert.Equal("Spec 3", (await current.ReadAsync<JsonElement>()).GetProperty("title").GetString());
        Assert.Empty((await ItemsAsync(admin, baseUrl, "history")).Items);
    }

    [Fact]
    public async Task Emptying_trash_deletes_docs_and_comments_for_good_with_their_files()
    {
        var (admin, orgId, projectId, author, comment) = await SetUpAsync();
        var baseUrl = $"/api/orgs/{orgId}/storage";
        await PutMediaAsync(author, comment, "video", Webm(2000), "video/webm").ExpectAsync(HttpStatusCode.NoContent);
        var videoKey = await WithDbAsync(db => db.StoredObjects.Where(o => o.AnnotationId == comment).Select(o => o.StorageKey).SingleAsync());
        await author.DeleteAsync(new Uri($"/api/annotations/{comment}?version=1", UriKind.Relative)).ExpectAsync(HttpStatusCode.NoContent);

        using var board = await author.PostJsonAsync($"/api/orgs/{orgId}/docs", new { title = $"Board {Guid.NewGuid():N}", kind = "board" });
        var boardId = (await board.ReadAsync<DocSummaryDto>(HttpStatusCode.Created)).Id;
        await UploadBoardImageAsync(author, boardId, Png).ExpectAsync(HttpStatusCode.Created);
        var imageKey = await WithDbAsync(db => db.StoredObjects.Where(o => o.DocId == boardId).Select(o => o.StorageKey).SingleAsync());
        await author.DeleteAsync(new Uri($"/api/docs/{boardId}?version=1", UriKind.Relative)).ExpectAsync(HttpStatusCode.NoContent);
        var keep = await CommentAsync(author, projectId); // not deleted: not in the trash

        var trash = (await ItemsAsync(admin, baseUrl, "trash")).Items;
        Assert.Equal([$"trash-comment:{comment}", $"trash-doc:{boardId}"], trash.Select(t => t.Id).Order(StringComparer.Ordinal));
        var preview = await PreviewAsync(admin, baseUrl, [.. trash.Select(t => t.Id)]);
        Assert.Contains(preview.Consequences, c => c.Contains("1 deleted doc", StringComparison.Ordinal) && c.Contains("can't be restored", StringComparison.Ordinal));
        Assert.Contains(preview.Consequences, c => c.Contains("1 deleted comment is gone for good", StringComparison.Ordinal));
        await admin.PostJsonAsync($"{baseUrl}/delete", new { itemIds = trash.Select(t => t.Id), confirmToken = preview.ConfirmToken }).ExpectAsync(HttpStatusCode.OK);

        Assert.False(File.Exists(MediaFile(videoKey)));
        Assert.False(File.Exists(MediaFile(imageKey)));
        await author.PostAsync(new Uri($"/api/docs/{boardId}/restore", UriKind.Relative), null).ExpectAsync(HttpStatusCode.NotFound);
        Assert.False(await WithDbAsync(db => db.Annotations.AnyAsync(a => a.Id == comment)));
        Assert.True(await WithDbAsync(db => db.Annotations.AnyAsync(a => a.Id == keep)));
        Assert.False(await WithDbAsync(db => db.StoredObjects.AnyAsync(o => o.AnnotationId == comment || o.DocId == boardId)));
        Assert.Empty((await ItemsAsync(admin, baseUrl, "trash")).Items);
    }

    [Fact]
    public async Task Pictures_taken_off_a_board_are_listed_and_can_be_deleted_without_touching_the_board()
    {
        var (admin, orgId, _, author, _) = await SetUpAsync();
        var baseUrl = $"/api/orgs/{orgId}/storage";
        using var board = await author.PostJsonAsync($"/api/orgs/{orgId}/docs", new { title = "Moodboard", kind = "board" });
        var boardId = (await board.ReadAsync<DocSummaryDto>(HttpStatusCode.Created)).Id;
        await UploadBoardImageAsync(author, boardId, Png).ExpectAsync(HttpStatusCode.Created);
        await UploadBoardImageAsync(author, boardId, [.. Png, .. new byte[500]]).ExpectAsync(HttpStatusCode.Created);
        var files = await WithDbAsync(db => db.StoredObjects.Where(o => o.DocId == boardId).OrderBy(o => o.Size).ToListAsync());
        var (kept, removed) = (files[0], files[1]);

        // Only the first is on the board; both were uploaded over an hour ago.
        using (var ydoc = new YDotNet.Document.Doc())
        {
            var cards = ydoc.Map("cards");
            using (var write = ydoc.WriteTransaction())
            {
                cards.Insert(write, "card-1", YDotNet.Document.Cells.Input.Map(new Dictionary<string, YDotNet.Document.Cells.Input>
                {
                    ["type"] = YDotNet.Document.Cells.Input.String("image"),
                    ["mediaId"] = YDotNet.Document.Cells.Input.String(kept.StorageKey[(kept.StorageKey.LastIndexOf('/') + 1)..]),
                }));
                write.Commit();
            }

            using var read = ydoc.ReadTransaction();
            var state = read.StateDiffV1([0]);
            await WithDbAsync(async db =>
            {
                await db.Docs.Where(d => d.Id == boardId).ExecuteUpdateAsync(u => u.SetProperty(d => d.State, state));
                return await db.StoredObjects.Where(o => o.DocId == boardId).ExecuteUpdateAsync(u => u.SetProperty(o => o.CreatedAt, o => o.CreatedAt.AddHours(-2)));
            });
        }

        var category = (await OverviewAsync(admin, orgId)).Categories.Single(c => c.Id == "unused-pictures");
        Assert.Equal((1, removed.Size), (category.Count, category.Bytes));
        var unused = Assert.Single((await ItemsAsync(admin, baseUrl, "unused-pictures")).Items);
        Assert.Equal(($"file:{removed.Id}", "No longer on the board"), (unused.Id, unused.Detail));

        var preview = await PreviewAsync(admin, baseUrl, unused.Id);
        Assert.Contains(preview.Consequences, c => c.Contains("1 picture that's no longer on its board is removed", StringComparison.Ordinal));
        Assert.DoesNotContain(preview.Consequences, c => c.Contains("missing picture", StringComparison.Ordinal));
        var onBoard = await PreviewAsync(admin, baseUrl, $"file:{kept.Id}");
        Assert.Contains(onBoard.Consequences, c => c.Contains("“Moodboard” will show 1 missing picture", StringComparison.Ordinal));

        await admin.PostJsonAsync($"{baseUrl}/delete", new { itemIds = new[] { unused.Id }, confirmToken = preview.ConfirmToken }).ExpectAsync(HttpStatusCode.OK);
        Assert.False(File.Exists(MediaFile(removed.StorageKey)));
        Assert.True(File.Exists(MediaFile(kept.StorageKey)));
        Assert.Empty((await ItemsAsync(admin, baseUrl, "unused-pictures")).Items);
    }

    [Fact]
    public async Task Files_stored_before_tracking_are_found_and_strays_can_be_deleted_by_the_server_admin()
    {
        var admin = await factory.SignInAsAdminAsync();
        var stray = $"stray/{Guid.NewGuid():N}.bin";
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var store = scope.ServiceProvider.GetRequiredService<IMediaStore>();
            using var content = new MemoryStream(new byte[1234]);
            await store.PutAsync(stray, content, "application/octet-stream", CancellationToken.None);
            var db = scope.ServiceProvider.GetRequiredService<InklayerDbContext>();
            Assert.True(await StorageBackfill.RunAsync(db, store, DateTime.UtcNow.AddHours(2), CancellationToken.None) >= 1);
            Assert.Equal(0, await StorageBackfill.RunAsync(db, store, DateTime.UtcNow.AddHours(2), CancellationToken.None)); // nothing twice
        }

        var item = Assert.Single((await ItemsAsync(admin, "/api/admin/storage", "unattached")).Items, i => i.Title == stray);
        Assert.Equal(1234, item.Size);
        var preview = await PreviewAsync(admin, "/api/admin/storage", item.Id);
        await admin.PostJsonAsync("/api/admin/storage/delete", new { itemIds = new[] { item.Id }, confirmToken = preview.ConfirmToken }).ExpectAsync(HttpStatusCode.OK);
        Assert.False(File.Exists(MediaFile(stray)));

        using var overview = await admin.GetAsync(new Uri("/api/admin/storage", UriKind.Relative));
        var body = await overview.ReadAsync<JsonElement>();
        Assert.Equal("disk", body.GetProperty("backend").GetString());
        Assert.True(body.GetProperty("databaseBytes").GetInt64() > 0);
    }

    [Fact]
    public async Task The_server_admin_sets_caps_that_apply_to_every_organisation()
    {
        var (admin, orgId, _, author, comment) = await SetUpAsync();
        var used = (await OverviewAsync(admin, orgId)).Usage.UsedBytes;
        await admin.PutJsonAsync("/api/admin/storage/limits", new { totalBytes = -1, defaultOrgBytes = (long?)null, warnPercent = 80 }).ExpectAsync(HttpStatusCode.BadRequest);
        try
        {
            await admin.PutJsonAsync("/api/admin/storage/limits", new { totalBytes = (long?)null, defaultOrgBytes = used + 100, warnPercent = 90 }).ExpectAsync(HttpStatusCode.OK);
            var overview = await OverviewAsync(admin, orgId);
            Assert.Equal((used + 100, 90), (overview.Usage.LimitBytes, overview.Usage.WarnPercent));
            await PutMediaAsync(author, comment, "video", Webm(1000), "video/webm").ExpectAsync(HttpStatusCode.InsufficientStorage);
        }
        finally
        {
            await admin.PutJsonAsync("/api/admin/storage/limits", new { totalBytes = (long?)null, defaultOrgBytes = (long?)null, warnPercent = 80 }).ExpectAsync(HttpStatusCode.OK);
        }

        await PutMediaAsync(author, comment, "video", Webm(1000), "video/webm").ExpectAsync(HttpStatusCode.NoContent);
    }
}
