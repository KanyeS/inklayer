using Inklayer.Api.Features.Diagrams;
using Microsoft.Extensions.DependencyInjection;

namespace Inklayer.Tests.Diagrams;

public sealed class DiagramBlocksTests
{
    [Fact]
    public void Finds_closed_mermaid_blocks_with_the_line_their_text_starts_on()
    {
        var blocks = DiagramBlocks.Find("# Plan\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nText\n\n~~~Mermaid\nsequenceDiagram\n~~~\n");
        Assert.Equal(2, blocks.Count);
        Assert.Equal(new DiagramBlock(1, 4, "flowchart LR\n  A --> B\n"), blocks[0]);
        Assert.Equal(new DiagramBlock(2, 11, "sequenceDiagram\n"), blocks[1]);
    }

    [Theory]
    [InlineData("```mermaid\nflowchart LR")]
    [InlineData("```js\nlet a\n```")]
    [InlineData("````md\n```mermaid\ngraph TD\n```\n````")]
    public void Skips_unclosed_blocks_other_code_and_mermaid_inside_other_code(string markdown) =>
        Assert.Empty(DiagramBlocks.Find(markdown));

    [Fact]
    public void Closes_on_a_fence_at_least_as_long_with_the_same_character()
    {
        Assert.Equal("graph TD\n```\nA-->B\n", Assert.Single(DiagramBlocks.Find("````mermaid\ngraph TD\n```\nA-->B\n````")).Source);
        Assert.Single(DiagramBlocks.Find("```mermaid\r\ngraph TD\r\n```"));
    }
}

/// <summary>The server's side of the diagrams service's API, against answers shaped like the real service's.</summary>
public sealed class DiagramServiceTests
{
    private static (Inklayer.Api.Features.Diagrams.DiagramService Service, Infrastructure.FakeOutboundHandler Http) Create(string token = "")
    {
        var http = new Infrastructure.FakeOutboundHandler();
        var services = new ServiceCollection();
        services.AddHttpClient(Inklayer.Api.Features.Diagrams.DiagramService.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => http);
        var clients = services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>();
        var options = Microsoft.Extensions.Options.Options.Create(new DiagramOptions { RendererUrl = "http://diagrams:3000", Token = token });
        return (new Inklayer.Api.Features.Diagrams.DiagramService(clients, options), http);
    }

    [Fact]
    public async Task Checks_diagrams_and_reads_problems()
    {
        var (service, http) = Create("secret");
        http.Responders["http://diagrams:3000/check"] = (_, _) => new HttpResponseMessage(System.Net.HttpStatusCode.OK)
        {
            Content = new StringContent("""{"results":[null,{"line":3,"message":"couldn't read this line","detail":"Parse error on line 4"}]}""", System.Text.Encoding.UTF8, "application/json"),
        };
        var results = await service.CheckAsync(["graph TD\n A-->B", "flowchart LR\n A --> B{x\n B --> C"], CancellationToken.None);
        Assert.Null(results[0]);
        Assert.Equal(new DiagramProblem(3, "couldn't read this line", "Parse error on line 4"), results[1]);
        var (request, body) = Assert.Single(http.Requests);
        Assert.Equal("Bearer secret", request.Headers.Authorization?.ToString());
        Assert.Contains("\"theme\":\"light\"", body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Draws_pictures_and_says_why_one_cannot_be_drawn()
    {
        var (service, http) = Create();
        http.Responders["http://diagrams:3000/render"] = (_, body) => body.Contains("BROKEN", StringComparison.Ordinal)
            ? new HttpResponseMessage(System.Net.HttpStatusCode.UnprocessableEntity)
            {
                Content = new StringContent("""{"line":null,"message":"this diagram has nothing to play","detail":""}""", System.Text.Encoding.UTF8, "application/json"),
            }
            : new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new ByteArrayContent([0x47, 0x49, 0x46]) { Headers = { ContentType = new("image/gif") } } };

        var picture = await service.RenderAsync("flowchart LR\n A --> B", "gif", "dark", CancellationToken.None);
        Assert.Equal("image/gif", picture.ContentType);
        Assert.Equal([0x47, 0x49, 0x46], picture.Bytes);
        var problem = await Assert.ThrowsAsync<DiagramProblemException>(() => service.RenderAsync("BROKEN", "gif", "light", CancellationToken.None));
        Assert.Null(problem.Problem.Line);

        http.Responders["http://diagrams:3000/render"] = (_, _) => new HttpResponseMessage(System.Net.HttpStatusCode.ServiceUnavailable);
        await Assert.ThrowsAsync<DiagramServiceUnavailableException>(() => service.RenderAsync("graph TD", "png", "light", CancellationToken.None));
    }
}
