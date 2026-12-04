using System.Net;
using Inklayer.Tests.Infrastructure;

namespace Inklayer.Tests.Features;

public sealed record FeatureDto(Guid Id, Guid ProjectId, string Name, List<string> UrlPatterns, List<string> RepoPaths, bool IsRestricted, int OpenComments, int Docs);

public sealed record FeatureMatchDto(Guid ProjectId, string ProjectName, Guid FeatureId, string FeatureName);

public sealed record FeatureCommentDto(Guid Id, Guid? FeatureId);

public sealed record FeatureDocDto(Guid Id, Guid? ProjectId, Guid? FeatureId, string? FeatureName = null);

/// <summary>Features: named parts of a product, the page addresses that belong to them, and the comments and docs in them.</summary>
[Collection(ApiTestGroup.Name)]
public sealed class FeatureTests(InklayerApiFactory factory)
{
    private static readonly object Anchor = new { element = new { path = new[] { "main > h1" }, tag = "h1" } };
    private static readonly object Geometry = new { kind = "Pin", point = new { x = 0.5, y = 0.5 } };

    /// <summary>A product with a Manager (Max) and an Editor (Eve).</summary>
    private async Task<(HttpClient Admin, Guid OrgId, Guid ProductId, HttpClient Max, HttpClient Eve)> SetUpAsync()
    {
        var admin = await factory.SignInAsAdminAsync();
        var org = await Scenario.CreateOrganizationAsync(admin);
        var product = await Scenario.CreateProjectAsync(admin, org.Id, "Shop");
        var (max, maxMe) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Viewer");
        await Scenario.GrantAsync(admin, product.Id, maxMe.Id, "Manager");
        var (eve, eveMe) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Viewer");
        await Scenario.GrantAsync(admin, product.Id, eveMe.Id, "Editor");
        return (admin, org.Id, product.Id, max, eve);
    }

    private static async Task<FeatureDto> CreateAsync(HttpClient client, Guid productId, string name, params string[] patterns)
    {
        using var response = await client.PostJsonAsync($"/api/projects/{productId}/features", new { name, urlPatterns = patterns });
        return await response.ReadAsync<FeatureDto>(HttpStatusCode.Created);
    }

    private static async Task<FeatureCommentDto> CommentAsync(HttpClient client, Guid productId, string url, Guid? featureId = null)
    {
        using var response = await client.PostJsonAsync($"/api/projects/{productId}/live/annotations",
            new { url, kind = "Pin", body = "Hi", anchor = Anchor, geometry = Geometry, viewportWidth = 1440, featureId });
        return await response.ReadAsync<FeatureCommentDto>(HttpStatusCode.Created);
    }

    private static async Task<T> GetAsync<T>(HttpClient client, string url)
    {
        using var response = await client.GetAsync(new Uri(url, UriKind.Relative));
        return await response.ReadAsync<T>();
    }

    [Fact]
    public async Task Managers_add_features_and_everyone_in_the_product_sees_them()
    {
        var (admin, _, productId, max, eve) = await SetUpAsync();
        using (admin)
        using (max)
        using (eve)
        {
            await eve.PostJsonAsync($"/api/projects/{productId}/features", new { name = "Checkout" }).ExpectAsync(HttpStatusCode.Forbidden);
            var checkout = await CreateAsync(max, productId, "Checkout", " shop.example.com/checkout* ", "shop.example.com/checkout*");
            Assert.Equal(["shop.example.com/checkout*"], checkout.UrlPatterns); // trimmed, once
            await max.PostJsonAsync($"/api/projects/{productId}/features", new { name = "checkout" }).ExpectAsync(HttpStatusCode.Conflict);
            await max.PostJsonAsync($"/api/projects/{productId}/features", new { name = "All", urlPatterns = new[] { "*" } }).ExpectAsync(HttpStatusCode.BadRequest);

            Assert.Equal(["Checkout"], (await GetAsync<List<FeatureDto>>(eve, $"/api/projects/{productId}/features")).Select(f => f.Name));

            await max.PatchJsonAsync($"/api/features/{checkout.Id}", new { name = "Payments", repoPaths = new[] { "src/pay/**" } }).ExpectAsync(HttpStatusCode.OK);
            var renamed = Assert.Single(await GetAsync<List<FeatureDto>>(eve, $"/api/projects/{productId}/features"));
            Assert.Equal("Payments", renamed.Name);
            Assert.Equal(["src/pay/**"], renamed.RepoPaths);
            Assert.Equal(["shop.example.com/checkout*"], renamed.UrlPatterns);
        }
    }

    [Fact]
    public async Task New_comments_go_in_the_feature_their_page_matches()
    {
        var (admin, orgId, productId, max, eve) = await SetUpAsync();
        using (admin)
        using (max)
        using (eve)
        {
            var site = CreateAsync(max, productId, "Site", "shop.example.com/*");
            var checkout = await CreateAsync(max, productId, "Checkout", "shop.example.com/checkout*");
            var siteId = (await site).Id;

            Assert.Equal(checkout.Id, (await CommentAsync(eve, productId, "https://shop.example.com/checkout/pay")).FeatureId);
            Assert.Equal(siteId, (await CommentAsync(eve, productId, "https://shop.example.com/cart")).FeatureId);
            Assert.Null((await CommentAsync(eve, productId, "https://blog.example.com/")).FeatureId);

            // Picked by hand, it wins; and it can be changed after.
            var picked = await CommentAsync(eve, productId, "https://shop.example.com/checkout", siteId);
            Assert.Equal(siteId, picked.FeatureId);
            await eve.PutJsonAsync($"/api/annotations/{picked.Id}/feature", new { featureId = checkout.Id }).ExpectAsync(HttpStatusCode.NoContent);
            Assert.Equal(checkout.Id, (await GetAsync<FeatureCommentDto>(eve, $"/api/annotations/{picked.Id}")).FeatureId);

            // The extension asks which product and feature a page is in.
            var match = await GetAsync<FeatureMatchDto>(eve, $"/api/orgs/{orgId}/features/match?url={Uri.EscapeDataString("https://shop.example.com/checkout?step=2")}");
            Assert.Equal((productId, checkout.Id), (match.ProjectId, match.FeatureId));
            await eve.GetAsync(new Uri($"/api/orgs/{orgId}/features/match?url={Uri.EscapeDataString("https://elsewhere.example/")}", UriKind.Relative))
                .ExpectAsync(HttpStatusCode.NoContent);

            Assert.Equal(2, (await GetAsync<List<FeatureDto>>(eve, $"/api/projects/{productId}/features")).Single(f => f.Id == checkout.Id).OpenComments);

            // Deleting a feature leaves its comments in the product, with no feature.
            await max.DeleteAsync(new Uri($"/api/features/{checkout.Id}", UriKind.Relative)).ExpectAsync(HttpStatusCode.NoContent);
            Assert.Null((await GetAsync<FeatureCommentDto>(eve, $"/api/annotations/{picked.Id}")).FeatureId);
        }
    }

    [Fact]
    public async Task Docs_in_a_product_can_be_in_one_of_its_features()
    {
        var (admin, orgId, productId, max, eve) = await SetUpAsync();
        using (admin)
        using (max)
        using (eve)
        {
            var checkout = await CreateAsync(max, productId, "Checkout");
            using (var created = await eve.PostJsonAsync($"/api/orgs/{orgId}/docs", new { title = "Pay flow", projectId = productId, featureId = checkout.Id }))
            {
                var doc = await created.ReadAsync<FeatureDocDto>(HttpStatusCode.Created);
                Assert.Equal(checkout.Id, doc.FeatureId);
                var info = await GetAsync<FeatureDocDto>(eve, $"/api/docs/{doc.Id}");
                Assert.Equal("Checkout", info.FeatureName);
            }

            // Only a feature of the doc's own product, and none in General.
            await admin.PostJsonAsync($"/api/orgs/{orgId}/docs", new { title = "Loose", featureId = checkout.Id }).ExpectAsync(HttpStatusCode.BadRequest);
        }
    }

    public sealed record LivePageDto(Guid ProjectId, string PageUrl, List<FeatureCommentDto> Annotations);

    public sealed record PageSummaryDto(string PageUrl, int OpenCount);

    public sealed record TreeIdsDto(List<FeatureDocDto> Docs);

    [Fact]
    public async Task Restricted_features_and_audiences_hide_their_comments_and_docs()
    {
        using var admin = await factory.SignInAsAdminAsync();
        var org = await Scenario.CreateOrganizationAsync(admin);
        var product = await Scenario.CreateProjectAsync(admin, org.Id, "Shop");
        var (ed, edMe) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Viewer");
        var (vi, viMe) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Viewer");
        var (fi, fiMe) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Viewer");
        var (ra, raMe) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Viewer");
        await Scenario.GrantAsync(admin, product.Id, edMe.Id, "Editor");
        foreach (var id in new[] { viMe.Id, fiMe.Id, raMe.Id })
        {
            await Scenario.GrantAsync(admin, product.Id, id, "Commenter");
        }

        // Admin pages: restricted, and only Ra is given it. Billing: for the Finance team, which Fi is in.
        using var created = await admin.PostJsonAsync($"/api/projects/{product.Id}/features", new { name = "Admin", urlPatterns = new[] { "shop.example.com/admin*" }, isRestricted = true });
        var restricted = await created.ReadAsync<FeatureDto>(HttpStatusCode.Created);
        await admin.PutJsonAsync($"/api/access/feature/{restricted.Id}/user/{raMe.Id}", new { role = "Commenter" }).ExpectAsync(HttpStatusCode.NoContent);
        var billing = await CreateAsync(admin, product.Id, "Billing", "shop.example.com/billing*");
        var finance = await Scenario.CreateTeamAsync(admin, org.Id, "Finance");
        await admin.PutJsonAsync($"/api/teams/{finance.Id}/members/{fiMe.Id}", new { }).ExpectAsync(HttpStatusCode.NoContent);
        await admin.PutJsonAsync($"/api/features/{billing.Id}/audience", new { teamIds = new[] { finance.Id } }).ExpectAsync(HttpStatusCode.NoContent);

        var secret = await CommentAsync(ra, product.Id, "https://shop.example.com/admin/users");
        Assert.Equal(restricted.Id, secret.FeatureId);
        var invoice = await CommentAsync(fi, product.Id, "https://shop.example.com/billing/invoices");
        Assert.Equal(billing.Id, invoice.FeatureId);

        async Task<bool> SeesAsync(HttpClient client, FeatureCommentDto comment, string url)
        {
            using var one = await client.GetAsync(new Uri($"/api/annotations/{comment.Id}", UriKind.Relative));
            var pages = await GetAsync<List<LivePageDto>>(client, $"/api/live/annotations?url={Uri.EscapeDataString(url)}");
            var listed = pages.SelectMany(p => p.Annotations).Any(a => a.Id == comment.Id);
            Assert.Equal(one.IsSuccessStatusCode, listed); // the list and the comment agree
            return listed;
        }

        // Restricted: product grants don't reach it, not even Editor; its own grant and Admins do.
        Assert.True(await SeesAsync(ra, secret, "https://shop.example.com/admin/users"));
        Assert.False(await SeesAsync(ed, secret, "https://shop.example.com/admin/users"));
        Assert.False(await SeesAsync(vi, secret, "https://shop.example.com/admin/users"));
        Assert.True(await SeesAsync(admin, secret, "https://shop.example.com/admin/users"));

        // Audience: Commenters outside Finance don't see it; Editors and above always do.
        Assert.True(await SeesAsync(fi, invoice, "https://shop.example.com/billing/invoices"));
        Assert.False(await SeesAsync(vi, invoice, "https://shop.example.com/billing/invoices"));
        Assert.True(await SeesAsync(ed, invoice, "https://shop.example.com/billing/invoices"));

        // Counts and the features list follow.
        Assert.DoesNotContain(await GetAsync<List<PageSummaryDto>>(vi, $"/api/projects/{product.Id}/live/pages"), p => p.PageUrl.Contains("/admin", StringComparison.Ordinal));
        Assert.Equal(new[] { "Admin", "Billing" }, (await GetAsync<List<FeatureDto>>(admin, $"/api/projects/{product.Id}/features")).Select(f => f.Name).Order());
        Assert.Empty(await GetAsync<List<FeatureDto>>(vi, $"/api/projects/{product.Id}/features"));

        // Docs in those features too.
        using var doc = await admin.PostJsonAsync($"/api/orgs/{org.Id}/docs", new { title = "Admin runbook", projectId = product.Id, featureId = restricted.Id });
        var runbook = await doc.ReadAsync<FeatureDocDto>(HttpStatusCode.Created);
        await ed.GetAsync(new Uri($"/api/docs/{runbook.Id}", UriKind.Relative)).ExpectAsync(HttpStatusCode.NotFound);
        Assert.DoesNotContain((await GetAsync<TreeIdsDto>(ed, $"/api/orgs/{org.Id}/docs")).Docs, d => d.Id == runbook.Id);
        Assert.Contains((await GetAsync<TreeIdsDto>(ra, $"/api/orgs/{org.Id}/docs")).Docs, d => d.Id == runbook.Id);

        // Nor can Vi put her own comment in a feature she can't see, or the server pick one for her.
        var mine = await CommentAsync(vi, product.Id, "https://shop.example.com/admin/help");
        Assert.Null(mine.FeatureId);
        await vi.PutJsonAsync($"/api/annotations/{mine.Id}/feature", new { featureId = restricted.Id }).ExpectAsync(HttpStatusCode.BadRequest);

        ed.Dispose();
        vi.Dispose();
        fi.Dispose();
        ra.Dispose();
    }
}
