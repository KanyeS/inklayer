using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Inklayer.Api.Features.Sites;
using Inklayer.Tests.Features;
using Inklayer.Tests.Infrastructure;
using Microsoft.AspNetCore.DataProtection;

namespace Inklayer.Tests.Mcp;

/// <summary>
/// Publishing a prototype through MCP: the assistant makes a site and gets a one-off upload token, then sends the zip from the
/// person's terminal (the MCP server can't read their files), so the build never passes through the assistant.
/// </summary>
public sealed partial class McpTests
{
    private static async Task<HttpResponseMessage> UploadWithTokenAsync(HttpClient client, string? token, byte[] zip)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/sites/uploads", UriKind.Relative)) { Content = new ByteArrayContent(zip) };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/zip");
        if (token is not null)
        {
            request.Headers.Add(SiteUploadTokens.Header, token);
        }

        return await client.SendAsync(request);
    }

    [Fact]
    public async Task An_assistant_publishes_a_build_with_a_one_off_upload_token()
    {
        var (admin, orgId, commenter) = await MemberAsync("Commenter");
        var (viewer, _) = await Scenario.AddProjectMemberAsync(factory, admin, orgId, "Viewer");
        await using var asCommenter = await ConnectAsync((await SignInAppAsync(commenter)).AccessToken);
        await using var asViewer = await ConnectAsync((await SignInAppAsync(viewer)).AccessToken);

        using var created = JsonDocument.Parse(Text(await asCommenter.CallToolAsync("create_site", new Dictionary<string, object?>
        {
            ["orgId"] = orgId, ["title"] = "Checkout prototype", ["folder"] = "Prototypes", ["description"] = "The new checkout, for review.",
        })));
        var siteId = created.RootElement.GetProperty("id").GetGuid();
        var url = created.RootElement.GetProperty("url").GetString()!;
        Assert.Matches("^http://localhost/sites/[0-9a-f]{32}/$", url);
        Assert.Equal("The new checkout, for review.", created.RootElement.GetProperty("description").GetString());

        using var ticket = JsonDocument.Parse(Text(await asCommenter.CallToolAsync("get_site_upload_url", new Dictionary<string, object?> { ["siteId"] = siteId })));
        var token = ticket.RootElement.GetProperty("token").GetString()!;
        Assert.Equal("http://localhost/api/sites/uploads", ticket.RootElement.GetProperty("uploadUrl").GetString());
        var command = ticket.RootElement.GetProperty("command").GetString()!;
        Assert.Contains("--data-binary @site.zip", command, StringComparison.Ordinal);
        Assert.Contains($"{SiteUploadTokens.Header}: {token}", command, StringComparison.Ordinal);

        // From the terminal: no sign-in, just the token.
        using var terminal = factory.CreateClient();
        using (var refused = await UploadWithTokenAsync(terminal, token, SiteTests.Zip(("package.json", "{}"), ("src/main.tsx", "x"))))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, refused.StatusCode);
            Assert.Contains("source code", await refused.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }

        using (var uploaded = await UploadWithTokenAsync(terminal, token, SiteTests.Zip(("dist/index.html", "<div id=\"root\"></div>"), ("dist/assets/app-Bx7kQ2pd.js", "1"))))
        {
            Assert.Equal(HttpStatusCode.Created, uploaded.StatusCode);
            Assert.Contains("\"live\":true", await uploaded.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }

        await UploadWithTokenAsync(terminal, null, SiteTests.Zip(("index.html", "x"))).ExpectAsync(HttpStatusCode.Forbidden); // no token, no session: refused before anything
        await UploadWithTokenAsync(terminal, token + "x", SiteTests.Zip(("index.html", "x"))).ExpectAsync(HttpStatusCode.Unauthorized);

        // The assistant sees the result, and the site is listed, as the person who uploaded it.
        var read = Text(await asViewer.CallToolAsync("read_site", new Dictionary<string, object?> { ["siteId"] = siteId }));
        Assert.Contains("\"liveVersion\":1", read, StringComparison.Ordinal);
        Assert.Contains(url, read, StringComparison.Ordinal);
        Assert.Contains(siteId.ToString(), Text(await asViewer.CallToolAsync("list_sites")), StringComparison.Ordinal);

        // Viewers can't get a token.
        var denied = await asViewer.CallToolAsync("get_site_upload_url", new Dictionary<string, object?> { ["siteId"] = siteId });
        Assert.True(denied.IsError);
        Assert.Contains("Commenter or above", Text(denied), StringComparison.Ordinal);

        admin.Dispose();
        commenter.Dispose();
        viewer.Dispose();
    }

    [Fact]
    public void Upload_tokens_are_for_one_site_and_person_and_expire()
    {
        var clock = new StepClock();
        var tokens = new SiteUploadTokens(new EphemeralDataProtectionProvider(), clock);
        var (siteId, userId) = (Guid.NewGuid(), Guid.NewGuid());
        var (token, expires) = tokens.Issue(siteId, userId);
        Assert.Equal((siteId, userId), tokens.Read(token));
        Assert.Equal(clock.Now.UtcDateTime + SiteUploadTokens.Lifetime, expires);
        Assert.Null(tokens.Read("not-a-token"));
        clock.Now += SiteUploadTokens.Lifetime + TimeSpan.FromSeconds(1);
        Assert.Null(tokens.Read(token));
    }

    private sealed class StepClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;

        public override DateTimeOffset GetUtcNow() => Now;
    }
}
