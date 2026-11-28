using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Inklayer.Api.Features.Diagrams;

/// <summary>
/// <c>Inklayer:Diagrams</c>: the diagrams service (client/apps/diagrams, the <c>diagrams</c> service in docker-compose),
/// which checks and draws mermaid diagrams in headless Chromium with the viewer's own code. Optional: without it, docs'
/// diagrams aren't checked for AI assistants and render_diagram is unavailable.
/// </summary>
public sealed class DiagramOptions
{
    public const string SectionName = "Inklayer:Diagrams";

    /// <summary>The service's address, e.g. <c>http://diagrams:3000</c>. Empty: off.</summary>
    public string RendererUrl { get; set; } = "";

    /// <summary>Sent as a bearer token, if the service wants one (its DIAGRAMS_TOKEN).</summary>
    public string Token { get; set; } = "";

    public bool IsConfigured => Uri.TryCreate(RendererUrl, UriKind.Absolute, out _);
}

/// <summary>Why a diagram can't be drawn.</summary>
/// <param name="Line">The line in the diagram's text, from 1, if mermaid says.</param>
public sealed record DiagramProblem(int? Line, string Message, string Detail);

/// <summary>A diagram in a doc that can't be drawn: which one, the doc line that's wrong, and what's wrong.</summary>
public sealed record DocDiagramProblem(int Diagram, int Line, string Message);

/// <summary>What checking a doc's diagrams found. <see cref="Checked"/> is false when the service couldn't be asked.</summary>
public sealed record DiagramReport(bool Checked, IReadOnlyList<DocDiagramProblem> Problems)
{
    public static readonly DiagramReport NotChecked = new(false, []);
}

/// <summary>A drawn diagram.</summary>
public sealed record DiagramPicture(byte[] Bytes, string ContentType);

/// <summary>The diagram can't be drawn (or, for a GIF, has nothing to animate).</summary>
public sealed class DiagramProblemException(DiagramProblem problem) : Exception(problem.Message)
{
    public DiagramProblem Problem { get; } = problem;
}

/// <summary>The diagrams service isn't set up, or didn't answer.</summary>
public sealed class DiagramServiceUnavailableException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>Checks and draws diagrams with the diagrams service. Replaced in tests.</summary>
public interface IDiagramService
{
    bool IsConfigured { get; }

    /// <summary>Each diagram's problem, or null if it draws. Throws <see cref="DiagramServiceUnavailableException"/>.</summary>
    Task<IReadOnlyList<DiagramProblem?>> CheckAsync(IReadOnlyList<string> sources, CancellationToken ct);

    /// <summary>The picture (png, gif or svg, light or dark). Throws <see cref="DiagramProblemException"/> or <see cref="DiagramServiceUnavailableException"/>.</summary>
    Task<DiagramPicture> RenderAsync(string source, string format, string theme, CancellationToken ct);
}

internal sealed class DiagramService(IHttpClientFactory clients, IOptions<DiagramOptions> options) : IDiagramService
{
    public const string HttpClientName = "diagrams";

    public bool IsConfigured => options.Value.IsConfigured;

    public static void Configure(IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<DiagramOptions>(configuration.GetSection(DiagramOptions.SectionName));
        // GIFs of long diagrams take a few seconds; the first request after a quiet spell starts the browser.
        services.AddHttpClient(HttpClientName, c => c.Timeout = TimeSpan.FromSeconds(60));
        services.AddSingleton<IDiagramService, DiagramService>();
        services.AddSingleton<DiagramChecker>();
        services.AddSingleton<DiagramFiles>();
    }

    public async Task<IReadOnlyList<DiagramProblem?>> CheckAsync(IReadOnlyList<string> sources, CancellationToken ct)
    {
        using var response = await SendAsync("check", new { diagrams = sources, theme = "light" }, ct);
        if (!response.IsSuccessStatusCode)
        {
            throw new DiagramServiceUnavailableException($"the diagram service answered {(int)response.StatusCode}");
        }

        var body = await response.Content.ReadFromJsonAsync<CheckResponse>(ct);
        return body?.Results is { } results && results.Count == sources.Count
            ? results
            : throw new DiagramServiceUnavailableException("the diagram service gave an answer it shouldn't");
    }

    public async Task<DiagramPicture> RenderAsync(string source, string format, string theme, CancellationToken ct)
    {
        using var response = await SendAsync("render", new { source, format, theme }, ct);
        if (response.StatusCode == HttpStatusCode.UnprocessableEntity)
        {
            var problem = await response.Content.ReadFromJsonAsync<DiagramProblem>(ct);
            throw new DiagramProblemException(problem ?? new DiagramProblem(null, "This diagram can't be drawn.", ""));
        }

        if (!response.IsSuccessStatusCode)
        {
            throw new DiagramServiceUnavailableException($"the diagram service answered {(int)response.StatusCode}");
        }

        var bytes = await response.Content.ReadAsByteArrayAsync(ct);
        return new DiagramPicture(bytes, response.Content.Headers.ContentType?.MediaType ?? "application/octet-stream");
    }

    private async Task<HttpResponseMessage> SendAsync(string path, object body, CancellationToken ct)
    {
        var settings = options.Value;
        if (!settings.IsConfigured)
        {
            throw new DiagramServiceUnavailableException("diagrams aren't set up on this server (Inklayer:Diagrams:RendererUrl)");
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(settings.RendererUrl.TrimEnd('/') + "/"), path))
        {
            Content = JsonContent.Create(body),
        };
        if (settings.Token.Length > 0)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.Token);
        }

        try
        {
            return await clients.CreateClient(HttpClientName).SendAsync(request, ct);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            throw new DiagramServiceUnavailableException("the diagram service didn't answer", e);
        }
    }

    private sealed record CheckResponse([property: JsonPropertyName("results")] List<DiagramProblem?> Results);
}

/// <summary>
/// Checks a doc's diagrams, for AI assistants' doc tools: problems with the doc lines they're on. Answers are kept a while
/// by each diagram's text, so reading or editing a doc again doesn't redraw diagrams that haven't changed.
/// </summary>
internal sealed partial class DiagramChecker(IDiagramService diagrams, IMemoryCache cache, ILogger<DiagramChecker> logger)
{
    private static readonly TimeSpan KeepFor = TimeSpan.FromHours(1);

    public async Task<DiagramReport> CheckAsync(string markdown, CancellationToken ct)
    {
        var blocks = DiagramBlocks.Find(markdown);
        if (blocks.Count == 0)
        {
            return new DiagramReport(true, []);
        }

        if (!diagrams.IsConfigured)
        {
            return DiagramReport.NotChecked;
        }

        var answers = new DiagramProblem?[blocks.Count];
        var unknown = new List<int>();
        for (var i = 0; i < blocks.Count; i++)
        {
            if (cache.TryGetValue(Key(blocks[i].Source), out Box? known) && known is not null)
            {
                answers[i] = known.Problem;
            }
            else
            {
                unknown.Add(i);
            }
        }

        if (unknown.Count > 0)
        {
            try
            {
                // The service takes a limited number at once.
                foreach (var batch in unknown.Chunk(40))
                {
                    var results = await diagrams.CheckAsync([.. batch.Select(i => blocks[i].Source)], ct);
                    for (var j = 0; j < batch.Length; j++)
                    {
                        answers[batch[j]] = results[j];
                        cache.Set(Key(blocks[batch[j]].Source), new Box(results[j]), new MemoryCacheEntryOptions { SlidingExpiration = KeepFor, Size = 1 });
                    }
                }
            }
            catch (DiagramServiceUnavailableException e)
            {
                LogUnavailable(logger, e, e.Message);
                return DiagramReport.NotChecked;
            }
        }

        var problems = new List<DocDiagramProblem>();
        for (var i = 0; i < blocks.Count; i++)
        {
            if (answers[i] is { } problem)
            {
                // Mermaid's line in the diagram, as a line of the doc (the opening fence's line when it doesn't say).
                var line = problem.Line is { } l ? blocks[i].FirstLine + l - 1 : blocks[i].FirstLine - 1;
                problems.Add(new DocDiagramProblem(blocks[i].Number, line, problem.Message));
            }
        }

        return new DiagramReport(true, problems);
    }

    private static string Key(string source) =>
        "diagram-check:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(source)));

    [LoggerMessage(Level = LogLevel.Warning, Message = "Couldn't check diagrams: {Reason}")]
    private static partial void LogUnavailable(ILogger logger, Exception exception, string reason);

    /// <summary>Holds a cached answer, including "no problem" (null).</summary>
    private sealed record Box(DiagramProblem? Problem);
}
