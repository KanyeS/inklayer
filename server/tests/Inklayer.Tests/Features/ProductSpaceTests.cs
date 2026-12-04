using System.Net;
using Inklayer.Api.Features.Docs;
using Inklayer.Tests.Infrastructure;
using Inklayer.Infrastructure.Persistence;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Inklayer.Tests.Features;

public sealed record SpaceDto(Guid? ProjectId, string Name, bool CanEdit, List<string> Folders);

public sealed record SpaceDocDto(Guid Id, string Folder, string Title, Guid? ProjectId, string Kind = "doc");

public sealed record SpaceTreeDto(List<string> Folders, List<SpaceDocDto> Docs, bool CanEdit, List<DocTagDto>? Tags, List<SpaceDto>? Spaces);

public sealed record SpaceDocInfoDto(Guid Id, int Version, bool CanEdit, bool CanManage, Guid? ProjectId, string? ProjectName, List<DocLinkDto> Links, List<DocSummaryDto> Backlinks);

/// <summary>
/// Docs in products' spaces: only people with access to the product see them, everywhere docs show up. General stays the
/// whole organisation's.
/// </summary>
[Collection(ApiTestGroup.Name)]
public sealed class ProductSpaceTests(InklayerApiFactory factory)
{
    /// <summary>
    /// One organisation with a product, Checkout. Ed is an Editor on Checkout; Cy is a Commenter in the organisation with
    /// no grant on it; Ada is an organisation Admin (sees every space without a grant).
    /// </summary>
    private async Task<Setup> SetUpAsync()
    {
        var admin = await factory.SignInAsAdminAsync();
        var org = await Scenario.CreateOrganizationAsync(admin);
        var product = await Scenario.CreateProjectAsync(admin, org.Id, $"Checkout {Guid.NewGuid():N}");
        var (ed, edMe) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Commenter");
        await Scenario.GrantAsync(admin, product.Id, edMe.Id, "Editor");
        var (cy, cyMe) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Commenter");
        var (ada, _) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Admin");
        return new Setup(admin, org.Id, product.Id, ed, cy, cyMe.Id, ada);
    }

    private sealed record Setup(HttpClient Admin, Guid OrgId, Guid ProductId, HttpClient Ed, HttpClient Cy, Guid CyId, HttpClient Ada) : IDisposable
    {
        public void Dispose()
        {
            Admin.Dispose();
            Ed.Dispose();
            Cy.Dispose();
            Ada.Dispose();
        }
    }

    private static async Task<SpaceDocDto> CreateAsync(HttpClient client, Guid orgId, string title, Guid? projectId, string folder = "", string kind = "doc")
    {
        using var response = await client.PostJsonAsync($"/api/orgs/{orgId}/docs", new { title, folder, projectId, kind });
        return await response.ReadAsync<SpaceDocDto>(HttpStatusCode.Created);
    }

    private static async Task<T> GetJsonAsync<T>(HttpClient client, string url)
    {
        using var response = await client.GetAsync(new Uri(url, UriKind.Relative));
        return await response.ReadAsync<T>();
    }

    /// <summary>Sets a doc's text on the server, as the docs hub would (links, tags and search follow).</summary>
    private async Task WriteAsync(Guid docId, string markdown)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var text = scope.ServiceProvider.GetRequiredService<DocText>();
        var db = scope.ServiceProvider.GetRequiredService<InklayerDbContext>();
        var author = await db.Docs.Where(d => d.Id == docId).Select(d => d.CreatedByUserId).SingleAsync();
        await text.EditAsync(docId, author, before => [new TextEdit(0, before.Length, markdown)], default);
    }

    [Fact]
    public async Task A_products_docs_are_only_for_people_with_access_to_it()
    {
        using var s = await SetUpAsync();
        var secret = await CreateAsync(s.Ed, s.OrgId, "Pricing experiments", s.ProductId);
        var open = await CreateAsync(s.Cy, s.OrgId, "Team handbook", null);
        await WriteAsync(secret.Id, "Discounts #pricing");

        // Ed sees both spaces; Cy only General, and nothing of the product's docs or their tags.
        var edTree = await GetJsonAsync<SpaceTreeDto>(s.Ed, $"/api/orgs/{s.OrgId}/docs");
        Assert.Equal([null, s.ProductId], edTree.Spaces!.Select(x => x.ProjectId));
        Assert.Contains(edTree.Docs, d => d.Id == secret.Id && d.ProjectId == s.ProductId);
        var cyTree = await GetJsonAsync<SpaceTreeDto>(s.Cy, $"/api/orgs/{s.OrgId}/docs");
        Assert.Equal([null], cyTree.Spaces!.Select(x => x.ProjectId));
        Assert.Equal([open.Id], cyTree.Docs.Select(d => d.Id));
        Assert.DoesNotContain(cyTree.Tags!, t => t.Tag == "pricing");
        Assert.Contains((await GetJsonAsync<SpaceTreeDto>(s.Ada, $"/api/orgs/{s.OrgId}/docs")).Docs, d => d.Id == secret.Id);

        await s.Cy.GetAsync(new Uri($"/api/docs/{secret.Id}", UriKind.Relative)).ExpectAsync(HttpStatusCode.NotFound);
        await s.Cy.GetAsync(new Uri($"/api/docs/{secret.Id}/history", UriKind.Relative)).ExpectAsync(HttpStatusCode.NotFound);
        Assert.Empty(await GetJsonAsync<List<DocSearchDto>>(s.Cy, $"/api/orgs/{s.OrgId}/docs/search?q=Discounts"));
        Assert.Single(await GetJsonAsync<List<DocSearchDto>>(s.Ed, $"/api/orgs/{s.OrgId}/docs/search?q=Discounts"));
        Assert.Empty(await GetJsonAsync<List<DocSummaryDto>>(s.Cy, $"/api/orgs/{s.OrgId}/docs/lookup?q=pricing"));
        Assert.DoesNotContain((await GetJsonAsync<DocGraphDto>(s.Cy, $"/api/orgs/{s.OrgId}/docs/graph")).Nodes, n => n.Id == $"d:{secret.Id}");
        Assert.DoesNotContain(await GetJsonAsync<List<DocTagDto>>(s.Cy, $"/api/orgs/{s.OrgId}/docs/tags"), t => t.Tag == "pricing");

        // Live editing is refused too.
        await using var cyLive = await DocsProbe.ConnectAsync(factory, s.Cy);
        await Assert.ThrowsAsync<HubException>(() => cyLive.OpenAsync(secret.Id));
        await using var edLive = await DocsProbe.ConnectAsync(factory, s.Ed);
        Assert.True((await edLive.OpenAsync(secret.Id)).CanEdit);

        // Cy can't add docs or folders to the product either.
        await s.Cy.PostJsonAsync($"/api/orgs/{s.OrgId}/docs", new { title = "Sneaky", projectId = s.ProductId }).ExpectAsync(HttpStatusCode.NotFound);
        await s.Cy.PostJsonAsync($"/api/orgs/{s.OrgId}/docs/folders", new { path = "Plans", projectId = s.ProductId }).ExpectAsync(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Each_space_has_its_own_paths()
    {
        using var s = await SetUpAsync();
        await CreateAsync(s.Ed, s.OrgId, "Roadmap", null, "Plans");
        var inProduct = await CreateAsync(s.Ed, s.OrgId, "Roadmap", s.ProductId, "Plans");
        await s.Ed.PostJsonAsync($"/api/orgs/{s.OrgId}/docs", new { title = "Roadmap", folder = "Plans", projectId = s.ProductId }).ExpectAsync(HttpStatusCode.Conflict);

        var tree = await GetJsonAsync<SpaceTreeDto>(s.Ed, $"/api/orgs/{s.OrgId}/docs");
        Assert.Equal(["Plans"], tree.Spaces!.Single(x => x.ProjectId == s.ProductId).Folders);
        Assert.Equal(["Plans"], tree.Folders);

        // Renaming a folder in General leaves the product's folder of the same name alone.
        await s.Ed.PatchJsonAsync($"/api/orgs/{s.OrgId}/docs/folders", new { from = "Plans", to = "Old plans" }).ExpectAsync(HttpStatusCode.OK);
        tree = await GetJsonAsync<SpaceTreeDto>(s.Ed, $"/api/orgs/{s.OrgId}/docs");
        Assert.Equal(["Old plans"], tree.Folders);
        Assert.Equal("Plans", tree.Docs.Single(d => d.Id == inProduct.Id).Folder);
    }

    [Fact]
    public async Task Links_prefer_their_own_space_and_hide_docs_the_reader_cant_open()
    {
        using var s = await SetUpAsync();
        var generalSpec = await CreateAsync(s.Ed, s.OrgId, "Spec", null);
        var productSpec = await CreateAsync(s.Ed, s.OrgId, "Spec", s.ProductId);
        var productNote = await CreateAsync(s.Ed, s.OrgId, "Notes", s.ProductId);
        var generalNote = await CreateAsync(s.Ed, s.OrgId, "Overview", null);
        await WriteAsync(productNote.Id, "See [[Spec]]");
        await WriteAsync(generalNote.Id, "See [[Spec]] and [[Notes]]");

        Assert.Equal(productSpec.Id, Assert.Single((await GetJsonAsync<SpaceDocInfoDto>(s.Ed, $"/api/docs/{productNote.Id}")).Links).DocId);
        var fromGeneral = await GetJsonAsync<SpaceDocInfoDto>(s.Ed, $"/api/docs/{generalNote.Id}");
        Assert.Equal(generalSpec.Id, fromGeneral.Links.Single(l => l.Text == "Spec").DocId);
        Assert.Equal(productNote.Id, fromGeneral.Links.Single(l => l.Text == "Notes").DocId);

        // Cy reads the General doc: the product's doc shows as a link to nothing, and doesn't show among backlinks.
        var asCy = await GetJsonAsync<SpaceDocInfoDto>(s.Cy, $"/api/docs/{generalNote.Id}");
        Assert.Null(asCy.Links.Single(l => l.Text == "Notes").DocId);
        Assert.DoesNotContain((await GetJsonAsync<SpaceDocInfoDto>(s.Cy, $"/api/docs/{generalSpec.Id}")).Backlinks, b => b.Id == productNote.Id);
    }

    [Fact]
    public async Task Moving_a_doc_to_a_product_needs_access_to_both_and_takes_it_away_from_others()
    {
        using var s = await SetUpAsync();
        var doc = await CreateAsync(s.Cy, s.OrgId, $"Launch {Guid.NewGuid():N}", null);
        var info = await GetJsonAsync<SpaceDocInfoDto>(s.Cy, $"/api/docs/{doc.Id}");

        // Cy can't move it into a product she can't see.
        await s.Cy.PutJsonAsync($"/api/docs/{doc.Id}/space", new { version = info.Version, projectId = s.ProductId }).ExpectAsync(HttpStatusCode.NotFound);

        using (var moved = await s.Ed.PutJsonAsync($"/api/docs/{doc.Id}/space", new { version = info.Version, projectId = s.ProductId }))
        {
            var changed = await moved.ReadAsync<SpaceChangedDto>();
            Assert.Equal(s.ProductId, changed.Doc.ProjectId);
            Assert.NotNull(changed.Doc.ProjectName);
        }

        await s.Cy.GetAsync(new Uri($"/api/docs/{doc.Id}", UriKind.Relative)).ExpectAsync(HttpStatusCode.NotFound);

        // A doc with the same path already in the product blocks moving another one there.
        var twin = await CreateAsync(s.Cy, s.OrgId, doc.Title, null);
        var twinInfo = await GetJsonAsync<SpaceDocInfoDto>(s.Ed, $"/api/docs/{twin.Id}");
        await s.Ed.PutJsonAsync($"/api/docs/{twin.Id}/space", new { version = twinInfo.Version, projectId = s.ProductId }).ExpectAsync(HttpStatusCode.Conflict);

        // And back to General: Cy has it again.
        var back = await GetJsonAsync<SpaceDocInfoDto>(s.Ed, $"/api/docs/{doc.Id}");
        await s.Ed.PutJsonAsync($"/api/docs/{doc.Id}/space", new { version = back.Version, projectId = (Guid?)null }).ExpectAsync(HttpStatusCode.Conflict); // twin is there now
        await s.Ed.DeleteAsync(new Uri($"/api/docs/{twin.Id}?version={twinInfo.Version}", UriKind.Relative)).ExpectAsync(HttpStatusCode.NoContent);
        await s.Ed.PutJsonAsync($"/api/docs/{doc.Id}/space", new { version = back.Version, projectId = (Guid?)null }).ExpectAsync(HttpStatusCode.OK);
        await s.Cy.GetAsync(new Uri($"/api/docs/{doc.Id}", UriKind.Relative)).ExpectAsync(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_folder_moves_to_a_product_with_everything_in_it()
    {
        using var s = await SetUpAsync();
        var plan = await CreateAsync(s.Ed, s.OrgId, "Plan", null, "Launch");
        var notes = await CreateAsync(s.Ed, s.OrgId, "Notes", null, "Launch/Week 1");
        await s.Ed.PostJsonAsync($"/api/orgs/{s.OrgId}/docs/folders", new { path = "Launch/Empty" }).ExpectAsync(HttpStatusCode.Created);

        // Cy can't move it into a product she can't see.
        await s.Cy.PatchJsonAsync($"/api/orgs/{s.OrgId}/docs/folders", new { from = "Launch", to = "Launch", acrossSpaces = true, toProjectId = s.ProductId })
            .ExpectAsync(HttpStatusCode.NotFound);
        await s.Ed.PatchJsonAsync($"/api/orgs/{s.OrgId}/docs/folders", new { from = "Launch", to = "Launch", acrossSpaces = true, toProjectId = s.ProductId })
            .ExpectAsync(HttpStatusCode.OK);

        var tree = await GetJsonAsync<SpaceTreeDto>(s.Ed, $"/api/orgs/{s.OrgId}/docs");
        Assert.All(tree.Docs.Where(d => d.Id == plan.Id || d.Id == notes.Id), d => Assert.Equal(s.ProductId, d.ProjectId));
        Assert.Equal(["Launch", "Launch/Empty", "Launch/Week 1"], tree.Spaces!.Single(x => x.ProjectId == s.ProductId).Folders);
        Assert.Empty(tree.Folders);
        await s.Cy.GetAsync(new Uri($"/api/docs/{notes.Id}", UriKind.Relative)).ExpectAsync(HttpStatusCode.NotFound);

        // A name already there in the product blocks the move.
        await CreateAsync(s.Ed, s.OrgId, "Plan", null, "Launch");
        await s.Ed.PatchJsonAsync($"/api/orgs/{s.OrgId}/docs/folders", new { from = "Launch", to = "Launch", acrossSpaces = true, toProjectId = s.ProductId })
            .ExpectAsync(HttpStatusCode.Conflict);
    }

    public sealed record SpaceChangedDto(SpaceDocInfoDto Doc, List<Guid> RelinkDocs);

    [Fact]
    public async Task Renaming_a_doc_rewrites_links_in_docs_the_renamer_cant_open()
    {
        using var s = await SetUpAsync();
        var target = await CreateAsync(s.Cy, s.OrgId, "Glossary", null);
        var hidden = await CreateAsync(s.Ed, s.OrgId, "Checkout notes", s.ProductId);
        await WriteAsync(hidden.Id, "Terms are in [[Glossary]].");
        var info = await GetJsonAsync<SpaceDocInfoDto>(s.Cy, $"/api/docs/{target.Id}");

        using var renamed = await s.Cy.PatchJsonAsync($"/api/docs/{target.Id}", new { version = info.Version, title = "Terms" });
        Assert.Empty((await renamed.ReadAsync<DocChangedDto>()).RelinkDocs); // nothing for Cy's browser to do: the server did it

        await using var scope = factory.Services.CreateAsyncScope();
        Assert.Equal("Terms are in [[Terms]].", await scope.ServiceProvider.GetRequiredService<DocText>().ReadAsync(hidden.Id, default));
    }

    [Fact]
    public async Task Mentions_in_a_products_doc_only_notify_people_who_can_open_it()
    {
        using var s = await SetUpAsync();
        var doc = await CreateAsync(s.Ed, s.OrgId, "Checkout review", s.ProductId);
        await using var live = await DocsProbe.ConnectAsync(factory, s.Ed);
        await live.OpenAsync(doc.Id);
        await live.UpdateAsync(doc.Id, 1);
        Assert.True(await live.SnapshotAsync(doc.Id, [1], $"Ask <@{s.CyId}>", 1));

        var inbox = await GetJsonAsync<InboxDto>(s.Cy, "/api/notifications");
        Assert.DoesNotContain(inbox.Items, i => i.DocId == doc.Id);
    }

    [Fact]
    public async Task A_products_kanban_tasks_and_sites_stay_in_the_product()
    {
        using var s = await SetUpAsync();
        var kanban = await CreateAsync(s.Ed, s.OrgId, "Checkout work", s.ProductId, kind: "kanban");
        var site = await CreateAsync(s.Ed, s.OrgId, "Checkout prototype", s.ProductId, kind: "site");

        await s.Cy.GetAsync(new Uri($"/api/kanbans/{kanban.Id}/tasks", UriKind.Relative)).ExpectAsync(HttpStatusCode.NotFound);
        Assert.DoesNotContain(await GetJsonAsync<List<SiteListDto>>(s.Cy, "/api/sites"), x => x.DocId == site.Id);
        Assert.Contains(await GetJsonAsync<List<SiteListDto>>(s.Ed, "/api/sites"), x => x.DocId == site.Id);

        // Nor can Cy make the product's doc public.
        await s.Cy.PostJsonAsync("/api/shares", new { kind = "doc", docId = kanban.Id }).ExpectAsync(HttpStatusCode.NotFound);
    }

    public sealed record SiteListDto(Guid DocId, string Title);
}
