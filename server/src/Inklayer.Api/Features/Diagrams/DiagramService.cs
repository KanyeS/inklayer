using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.ClearScript;
using Microsoft.ClearScript.JavaScript;
using Microsoft.ClearScript.V8;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Inklayer.Api.Features.Diagrams;

/// <summary>
/// <c>Inklayer:Diagrams</c>: the diagram check, which tells AI assistants which of a doc's mermaid diagrams can't be
/// drawn. It runs mermaid's own parser (client/apps/diagrams, built to <c>DiagramCheck/diagram-check.js</c>) in an
/// embedded V8 engine (ClearScript), started on the first check and closed again when idle.
/// </summary>
public sealed class DiagramOptions
{
    public const string SectionName = "Inklayer:Diagrams";

    /// <summary>False turns the check off (it needs about 115 MB while it's in use).</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>The parser script. Empty: <c>DiagramCheck/diagram-check.js</c> next to the server.</summary>
    public string ScriptPath { get; set; } = "";

    /// <summary>The engine's JavaScript heap, in MB; past it, the check fails and the engine starts afresh next time.</summary>
    public int MaxHeapMegabytes { get; set; } = 128;

    /// <summary>How long one check may take, in seconds.</summary>
    public int TimeoutSeconds { get; set; } = 10;

    /// <summary>How long the engine stays loaded after the last check, in seconds.</summary>
    public int IdleSeconds { get; set; } = 180;

    public string Script => ScriptPath.Length > 0 ? ScriptPath : Path.Combine(AppContext.BaseDirectory, "DiagramCheck", "diagram-check.js");
}

/// <summary>Why a diagram can't be drawn.</summary>
/// <param name="Line">The line in the diagram's text, from 1, if mermaid says.</param>
public sealed record DiagramProblem(int? Line, string Message, string Detail);

/// <summary>A diagram in a doc that can't be drawn: which one, the doc line that's wrong, and what's wrong.</summary>
public sealed record DocDiagramProblem(int Diagram, int Line, string Message);

/// <summary>What checking a doc's diagrams found. <see cref="Checked"/> is false when they couldn't be checked.</summary>
public sealed record DiagramReport(bool Checked, IReadOnlyList<DocDiagramProblem> Problems)
{
    public static readonly DiagramReport NotChecked = new(false, []);
}

/// <summary>The diagram check is off, missing, or failed.</summary>
public sealed class DiagramCheckUnavailableException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>Checks diagrams with mermaid's parser. Replaced in tests.</summary>
public interface IDiagramService
{
    bool IsAvailable { get; }

    /// <summary>Each diagram's problem, or null if it can be drawn. Throws <see cref="DiagramCheckUnavailableException"/>.</summary>
    Task<IReadOnlyList<DiagramProblem?>> CheckAsync(IReadOnlyList<string> sources, CancellationToken ct);
}

/// <summary>
/// Mermaid's parser in V8, one check at a time. The script defines <c>inklayerCheckDiagrams(json)</c>: a JSON list of
/// diagrams' text in, a promise of a JSON list of problems (or nulls) out. The engine has no host objects, a capped
/// heap and a time limit; after an error it's thrown away and started afresh on the next check.
/// </summary>
internal sealed partial class DiagramService(IOptions<DiagramOptions> options, TimeProvider clock, ILogger<DiagramService> logger)
    : IDiagramService, IDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly SemaphoreSlim gate = new(1, 1);
    private V8ScriptEngine? engine;
    private ITimer? idle;
    private long checks;
    private bool disposed;

    public bool IsAvailable => options.Value.Enabled && File.Exists(options.Value.Script);

    /// <summary>Whether the engine is loaded right now (for tests).</summary>
    internal bool IsLoaded => engine is not null;

    public static void Configure(IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<DiagramOptions>(configuration.GetSection(DiagramOptions.SectionName));
        services.AddSingleton<IDiagramService, DiagramService>();
        services.AddSingleton<DiagramChecker>();
    }

    public async Task<IReadOnlyList<DiagramProblem?>> CheckAsync(IReadOnlyList<string> sources, CancellationToken ct)
    {
        if (!IsAvailable)
        {
            throw new DiagramCheckUnavailableException("the diagram check isn't set up on this server");
        }

        if (sources.Count == 0)
        {
            return [];
        }

        await gate.WaitAsync(ct);
        try
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            idle?.Dispose();
            idle = null;
            var settings = options.Value;
            var v8 = engine ??= Start(settings);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(settings.TimeoutSeconds));
            // Stops script that's running (a parser stuck in a loop); WaitAsync below gives up on a promise that never settles.
            using var interrupt = timeout.Token.Register(v8.Interrupt);
            try
            {
                var promise = v8.Invoke("inklayerCheckDiagrams", JsonSerializer.Serialize(sources, Json));
                var answer = await promise.ToTask().WaitAsync(timeout.Token);
                var results = answer is string json ? JsonSerializer.Deserialize<List<DiagramProblem?>>(json, Json) : null;
                return results is not null && results.Count == sources.Count
                    ? results
                    : throw new DiagramCheckUnavailableException("the diagram check gave an answer it shouldn't");
            }
            catch (Exception e) when (e is ScriptEngineException or ScriptInterruptedException or OperationCanceledException or JsonException)
            {
                Stop();
                if (ct.IsCancellationRequested)
                {
                    throw;
                }

                throw new DiagramCheckUnavailableException(
                    e is OperationCanceledException or ScriptInterruptedException ? $"checking took longer than {settings.TimeoutSeconds} seconds" : "the diagram check failed",
                    e);
            }
            catch (DiagramCheckUnavailableException)
            {
                Stop();
                throw;
            }
        }
        finally
        {
            if (engine is not null && !disposed)
            {
                var check = ++checks;
                idle = clock.CreateTimer(_ => _ = CloseWhenIdleAsync(check), null, TimeSpan.FromSeconds(options.Value.IdleSeconds), Timeout.InfiniteTimeSpan);
            }

            gate.Release();
        }
    }

    private V8ScriptEngine Start(DiagramOptions settings)
    {
        string script;
        try
        {
            script = File.ReadAllText(settings.Script);
        }
        catch (IOException e)
        {
            throw new DiagramCheckUnavailableException("the diagram check's script couldn't be read", e);
        }

        var heap = (ulong)Math.Max(16, settings.MaxHeapMegabytes) * 1024 * 1024;
        // Ours is checked every 50 ms, and going over it fails the check (ScriptEngineException). V8's own limit, which
        // would stop the whole server, is far enough above it that a fast-growing heap can't reach it between samples.
        var constraints = new V8RuntimeConstraints { MaxOldSpaceSize = (int)(heap * 2 / (1024 * 1024)) + 256 };
        var created = new V8ScriptEngine("diagrams", constraints, V8ScriptEngineFlags.None)
        {
            MaxRuntimeHeapSize = checked((UIntPtr)heap),
            RuntimeHeapSizeSampleInterval = TimeSpan.FromMilliseconds(50),
        };
        try
        {
            var started = clock.GetTimestamp();
            created.Execute("diagram-check.js", script);
            var milliseconds = (long)clock.GetElapsedTime(started).TotalMilliseconds;
            LogStarted(logger, milliseconds);
            return created;
        }
        catch (Exception e) when (e is ScriptEngineException or ScriptInterruptedException)
        {
            created.Dispose();
            throw new DiagramCheckUnavailableException("the diagram check's script didn't load", e);
        }
    }

    private void Stop()
    {
        engine?.Dispose();
        engine = null;
    }

    /// <summary>Closes the engine if no check has come since <paramref name="check"/>.</summary>
    private async Task CloseWhenIdleAsync(long check)
    {
        await gate.WaitAsync();
        try
        {
            if (check == checks && engine is not null && !disposed)
            {
                idle?.Dispose();
                idle = null;
                Stop();
                LogStopped(logger);
            }
        }
        finally
        {
            gate.Release();
        }
    }

    public void Dispose()
    {
        gate.Wait();
        try
        {
            disposed = true;
            idle?.Dispose();
            idle = null;
            Stop();
        }
        finally
        {
            gate.Release();
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Diagram check: loaded mermaid's parser in {Milliseconds} ms")]
    private static partial void LogStarted(ILogger logger, long milliseconds);

    [LoggerMessage(Level = LogLevel.Information, Message = "Diagram check: closed after being idle")]
    private static partial void LogStopped(ILogger logger);
}

/// <summary>
/// Checks a doc's diagrams, for AI assistants' doc tools: problems with the doc lines they're on. Answers are kept a while
/// by each diagram's text, so reading or editing a doc again doesn't check diagrams that haven't changed again.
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

        if (!diagrams.IsAvailable)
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
                // A limited number at a time, so one call never holds the engine long.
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
            catch (DiagramCheckUnavailableException e)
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
