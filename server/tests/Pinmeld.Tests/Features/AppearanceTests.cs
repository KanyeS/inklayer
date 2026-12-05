using System.Net;
using Pinmeld.Tests.Infrastructure;
using Pinmeld.Tests.Network;

namespace Pinmeld.Tests.Features;

public sealed record DocThemeDto(List<string>? Palette = null, Dictionary<string, string>? Icons = null, Dictionary<string, string>? Colors = null);

public sealed record AppearanceDto(string? Accent, DocThemeDto? Docs);

public sealed record OrgDocThemeDto(DocThemeDto? Theme);

/// <summary>
/// Instance administrators choose the accent colour and the default docs look; an organisation's admins give their docs
/// their own look. The instance's look is shared, so these run on their own server, one at a time, and put it back.
/// </summary>
[Collection(NetworkTestGroup.Name)]
public sealed class AppearanceTests(PinmeldApiFactory factory)
{
    [Fact]
    public async Task Administrators_set_the_accent_and_default_docs_look_that_everyone_reads()
    {
        using var admin = await factory.SignInAsAdminAsync();
        using var anonymous = factory.CreateClient();
        try
        {
            using (var saved = await admin.PutJsonAsync("/api/admin/appearance", new
            {
                accent = " #0EA5E9 ",
                docs = new { palette = new[] { "#111111", "#111111", "#222222" }, icons = new Dictionary<string, string> { ["doc"] = "book-open", ["tag"] = "" } },
            }))
            {
                var body = await saved.ReadAsync<AppearanceDto>();
                Assert.Equal("#0ea5e9", body.Accent);
                Assert.Equal(["#111111", "#222222"], body.Docs!.Palette);
                Assert.Equal(new Dictionary<string, string> { ["doc"] = "book-open" }, body.Docs.Icons);
            }

            // Not signed in: the sign-in page takes the accent too.
            using var read = await anonymous.GetAsync(new Uri("/api/appearance", UriKind.Relative));
            Assert.Equal("#0ea5e9", (await read.ReadAsync<AppearanceDto>()).Accent);
        }
        finally
        {
            await admin.PutJsonAsync("/api/admin/appearance", new { accent = (string?)null, docs = (object?)null }).ExpectAsync(HttpStatusCode.OK);
        }

        using var cleared = await anonymous.GetAsync(new Uri("/api/appearance", UriKind.Relative));
        Assert.Equal(new AppearanceDto(null, null), await cleared.ReadAsync<AppearanceDto>());
    }

    [Fact]
    public async Task Malformed_looks_are_refused()
    {
        using var admin = await factory.SignInAsAdminAsync();
        var org = await Scenario.CreateOrganizationAsync(admin);
        await admin.PutJsonAsync("/api/admin/appearance", new { accent = "purple" }).ExpectAsync(HttpStatusCode.BadRequest);
        await admin.PutJsonAsync($"/api/orgs/{org.Id}/doc-theme", new { theme = new { icons = new Dictionary<string, string> { ["widget"] = "box" } } })
            .ExpectAsync(HttpStatusCode.BadRequest);
        await admin.PutJsonAsync($"/api/orgs/{org.Id}/doc-theme", new { theme = new { icons = new Dictionary<string, string> { ["doc"] = "Not An Icon!" } } })
            .ExpectAsync(HttpStatusCode.BadRequest);
        await admin.PutJsonAsync($"/api/orgs/{org.Id}/doc-theme", new { theme = new { palette = Enumerable.Repeat("#123456", 25) } })
            .ExpectAsync(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task An_organisations_admins_set_its_docs_look_and_its_members_read_it()
    {
        using var admin = await factory.SignInAsAdminAsync();
        var org = await Scenario.CreateOrganizationAsync(admin);
        var (orgAdmin, _) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Admin");
        var (editor, _) = await Scenario.AddMemberAsync(factory, admin, org.Id, "Editor");
        var other = await Scenario.CreateOrganizationAsync(admin);
        var (outsider, _) = await Scenario.AddMemberAsync(factory, admin, other.Id, "Admin");
        var path = $"/api/orgs/{org.Id}/doc-theme";

        using (var none = await editor.GetAsync(new Uri(path, UriKind.Relative)))
        {
            Assert.Null((await none.ReadAsync<OrgDocThemeDto>()).Theme);
        }

        var theme = new { palette = new[] { "#ff0000" }, icons = new Dictionary<string, string> { ["board"] = "map" }, colors = new Dictionary<string, string> { ["comment"] = "#00FF00" } };
        await editor.PutJsonAsync(path, new { theme }).ExpectAsync(HttpStatusCode.Forbidden);
        await outsider.PutJsonAsync(path, new { theme }).ExpectAsync(HttpStatusCode.NotFound);
        await orgAdmin.PutJsonAsync(path, new { theme }).ExpectAsync(HttpStatusCode.OK);

        using (var read = await editor.GetAsync(new Uri(path, UriKind.Relative)))
        {
            var saved = (await read.ReadAsync<OrgDocThemeDto>()).Theme!;
            Assert.Equal(["#ff0000"], saved.Palette);
            Assert.Equal("map", saved.Icons!["board"]);
            Assert.Equal("#00ff00", saved.Colors!["comment"]);
        }

        // Clearing it goes back to the instance's look.
        await orgAdmin.PutJsonAsync(path, new { theme = new { palette = Array.Empty<string>() } }).ExpectAsync(HttpStatusCode.OK);
        using var cleared = await editor.GetAsync(new Uri(path, UriKind.Relative));
        Assert.Null((await cleared.ReadAsync<OrgDocThemeDto>()).Theme);

        orgAdmin.Dispose();
        editor.Dispose();
        outsider.Dispose();
    }
}
