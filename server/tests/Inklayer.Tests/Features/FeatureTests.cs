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
}
