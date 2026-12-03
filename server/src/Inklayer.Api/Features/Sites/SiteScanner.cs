using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;

namespace Inklayer.Api.Features.Sites;

/// <summary><c>Inklayer:Sites</c>: hosted prototype sites.</summary>
public sealed class SiteOptions
{
    public const string SectionName = "Inklayer:Sites";

    /// <summary>A Google Web Risk API key, to check the addresses in uploaded sites against Google's lists of malware and
    /// phishing. Without one, that check is skipped (and the site's page says so).</summary>
    public string WebRiskApiKey { get; set; } = "";

    /// <summary>retire.js's database of JavaScript libraries with known vulnerabilities (Apache-2.0), fetched once a day.
    /// Empty turns the check off.</summary>
    public string RetireRepositoryUrl { get; set; } = "https://raw.githubusercontent.com/RetireJS/retire.js/master/repository/jsrepository.json";

    /// <summary>How many uploads of a site are kept (the live one among them); older ones are deleted.</summary>
    public int KeepVersions { get; set; } = 3;
}

/// <summary>Looks hosts up in a list of known-dangerous sites.</summary>
public interface ISiteThreatLookup
{
    bool Configured { get; }

    /// <summary>The hosts found on the list, with the threat type.</summary>
    Task<IReadOnlyList<(string Host, string Threat)>> SearchAsync(IReadOnlyList<string> hosts, CancellationToken ct);
}

/// <summary>Google Web Risk's <c>uris.search</c>: only host names are sent, never the site's files.</summary>
internal sealed class WebRiskLookup(IHttpClientFactory http, IOptions<SiteOptions> options) : ISiteThreatLookup
{
    public const string ClientName = "web-risk";

    public bool Configured => options.Value.WebRiskApiKey.Length > 0;

    public async Task<IReadOnlyList<(string Host, string Threat)>> SearchAsync(IReadOnlyList<string> hosts, CancellationToken ct)
    {
        var client = http.CreateClient(ClientName);
        var found = new System.Collections.Concurrent.ConcurrentBag<(string, string)>();
        await Parallel.ForEachAsync(hosts, new ParallelOptions { MaxDegreeOfParallelism = 8, CancellationToken = ct }, async (host, token) =>
        {
            var url = "https://webrisk.googleapis.com/v1/uris:search?threatTypes=MALWARE&threatTypes=SOCIAL_ENGINEERING&threatTypes=UNWANTED_SOFTWARE"
                + $"&uri={Uri.EscapeDataString($"https://{host}/")}&key={Uri.EscapeDataString(options.Value.WebRiskApiKey)}";
            using var response = await client.GetAsync(new Uri(url), token);
            response.EnsureSuccessStatusCode();
            using var json = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(token), cancellationToken: token);
            if (json.RootElement.TryGetProperty("threat", out var threat) && threat.TryGetProperty("threatTypes", out var types))
            {
                found.Add((host, string.Join(", ", types.EnumerateArray().Select(t => t.GetString()))));
            }
        });
        return [.. found];
    }
}

/// <summary>A JavaScript library version with known vulnerabilities, as retire.js describes it.</summary>
internal sealed record RetireLibrary(string Name, IReadOnlyList<Regex> Content, IReadOnlyList<Regex> FileNames, IReadOnlyList<RetireVulnerability> Vulnerabilities);

internal sealed record RetireVulnerability(string? AtOrAbove, string Below, string Severity, string Summary, string? Link);

/// <summary>retire.js's library database, fetched and kept for a day; null while it can't be had.</summary>
internal sealed partial class RetireDatabase(IHttpClientFactory http, IOptions<SiteOptions> options, TimeProvider clock, ILogger<RetireDatabase> logger) : IDisposable
{
    public const string ClientName = "retire";
    private static readonly TimeSpan Keep = TimeSpan.FromDays(1);

    /// <summary>After a failed fetch, uploads aren't held up trying again until this has passed.</summary>
    internal static readonly TimeSpan RetryAfter = TimeSpan.FromHours(1);
    private DateTimeOffset? _failedAt;
    private readonly SemaphoreSlim _lock = new(1, 1);
    private (IReadOnlyList<RetireLibrary> Libraries, DateTimeOffset At)? _cached;

    public async Task<IReadOnlyList<RetireLibrary>?> GetAsync(CancellationToken ct)
    {
        await _lock.WaitAsync(ct);
        try
        {
            if (_cached is { } c && clock.GetUtcNow() - c.At < Keep)
            {
                return c.Libraries;
            }

            if (options.Value.RetireRepositoryUrl.Length == 0 || (_failedAt is { } failed && clock.GetUtcNow() - failed < RetryAfter))
            {
                return _cached?.Libraries; // an older copy if there is one
            }

            try
            {
                var json = await http.CreateClient(ClientName).GetStringAsync(new Uri(options.Value.RetireRepositoryUrl), ct);
                _cached = (Parse(json), clock.GetUtcNow());
                _failedAt = null;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
            {
                _failedAt = clock.GetUtcNow();
                FetchFailed(logger, ex);
            }

            return _cached?.Libraries;
        }
        finally
        {
            _lock.Release();
        }
    }

    public void Dispose() => _lock.Dispose();

    [LoggerMessage(Level = LogLevel.Warning, Message = "Couldn't fetch the retire.js library database; uploaded sites aren't checked for vulnerable libraries for the next hour")]
    private static partial void FetchFailed(ILogger logger, Exception ex);

    /// <summary>For tests: use this database instead of fetching one.</summary>
    internal void Use(string json) => _cached = (Parse(json), clock.GetUtcNow().AddYears(100));

    /// <summary>retire.js's version pattern, put where the database says <c>§§version§§</c>.</summary>
    private const string VersionPattern = @"[0-9][0-9.a-z_\-]+";

    internal static List<RetireLibrary> Parse(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var libraries = new List<RetireLibrary>();
        foreach (var lib in doc.RootElement.EnumerateObject())
        {
            if (lib.Value.ValueKind != JsonValueKind.Object || !lib.Value.TryGetProperty("extractors", out var extractors)
                || !lib.Value.TryGetProperty("vulnerabilities", out var vulns))
            {
                continue;
            }

            List<Regex> Patterns(string kind) => extractors.TryGetProperty(kind, out var list) && list.ValueKind == JsonValueKind.Array
                ? [.. list.EnumerateArray().Select(p => p.GetString()).OfType<string>().Select(Compile).OfType<Regex>()]
                : [];

            var vulnerabilities = vulns.EnumerateArray().Where(v => v.TryGetProperty("below", out _)).Select(v => new RetireVulnerability(
                v.TryGetProperty("atOrAbove", out var a) ? a.GetString() : null,
                v.GetProperty("below").GetString() ?? "",
                v.TryGetProperty("severity", out var s) ? s.GetString() ?? "medium" : "medium",
                v.TryGetProperty("identifiers", out var ids) && ids.TryGetProperty("summary", out var summary) ? summary.GetString() ?? "" : "",
                v.TryGetProperty("info", out var info) && info.ValueKind == JsonValueKind.Array ? info.EnumerateArray().Select(i => i.GetString()).FirstOrDefault(i => i?.StartsWith("https://", StringComparison.Ordinal) == true) : null))
                .ToList();
            libraries.Add(new RetireLibrary(lib.Name, Patterns("filecontent"), Patterns("filename"), vulnerabilities));
        }

        return libraries;
    }

    private static Regex? Compile(string pattern)
    {
        try
        {
            return new Regex(pattern.Replace("§§version§§", VersionPattern, StringComparison.Ordinal), RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(500));
        }
        catch (ArgumentException)
        {
            return null; // a JavaScript-only pattern .NET can't read: that one check is skipped
        }
    }
}

/// <summary>
/// The checks at upload that look things up: JavaScript libraries with known vulnerabilities (retire.js's database) and
/// addresses on Google's lists of malware and phishing sites (Web Risk). Both are advisory except a Web Risk hit, which
/// blocks the upload from being served. A safety net only: what keeps a site away from Inklayer is the sandbox (SiteFiles).
/// </summary>
internal sealed partial class SiteScanner(RetireDatabase retire, ISiteThreatLookup threats, ILogger<SiteScanner> logger)
{
    /// <summary>Only this much JavaScript is searched for libraries, so an upload can't keep the server busy for long.</summary>
    public const long MaxScannedBytes = 30L * 1024 * 1024;

    public async Task<List<SiteFinding>> ScanAsync(IReadOnlyDictionary<string, string> texts, IReadOnlyList<string> hosts, CancellationToken ct)
    {
        var findings = new List<SiteFinding>();
        var libraries = await retire.GetAsync(ct);
        if (libraries is null)
        {
            findings.Add(new SiteFinding(SiteFindingSeverity.Info, "Libraries weren't checked for known vulnerabilities.", "The list of vulnerable libraries couldn't be fetched."));
        }
        else
        {
            findings.AddRange(Libraries(texts, libraries));
        }

        if (!threats.Configured)
        {
            findings.Add(new SiteFinding(SiteFindingSeverity.Info, "Addresses weren't checked against malware and phishing lists.",
                "An administrator can turn this on with a Google Web Risk key (Inklayer:Sites:WebRiskApiKey)."));
        }
        else if (hosts.Count > 0)
        {
            try
            {
                foreach (var (host, threat) in await threats.SearchAsync(hosts, ct))
                {
                    findings.Add(new SiteFinding(SiteFindingSeverity.Blocked, $"The site uses {host}, which is on Google's list of dangerous sites.",
                        $"Listed as {threat.ToLowerInvariant().Replace('_', ' ')}. This version won't be served."));
                }
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
            {
                WebRiskFailed(logger, ex);
                findings.Add(new SiteFinding(SiteFindingSeverity.Info, "Addresses couldn't be checked against malware and phishing lists this time.", "Google Web Risk didn't answer."));
            }
        }

        return findings;
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Google Web Risk couldn't be reached to check an uploaded site")]
    private static partial void WebRiskFailed(ILogger logger, Exception ex);

    internal static List<SiteFinding> Libraries(IReadOnlyDictionary<string, string> texts, IReadOnlyList<RetireLibrary> libraries)
    {
        var found = new Dictionary<(string Library, string Version), string>();
        long scanned = 0;
        foreach (var (path, text) in texts.Where(t => Path.GetExtension(t.Key).ToLowerInvariant() is ".js" or ".mjs" or ".cjs").OrderBy(t => t.Key, StringComparer.Ordinal))
        {
            if ((scanned += text.Length) > MaxScannedBytes)
            {
                break;
            }

            var file = Path.GetFileName(path);
            foreach (var lib in libraries)
            {
                foreach (var version in Versions(lib.FileNames, file).Concat(Versions(lib.Content, text)))
                {
                    found.TryAdd((lib.Name, version), path);
                }
            }
        }

        var findings = new List<SiteFinding>();
        foreach (var ((name, version), path) in found)
        {
            var lib = libraries.First(l => l.Name == name);
            var hits = lib.Vulnerabilities.Where(v => Compare(version, v.Below) < 0 && (v.AtOrAbove is null || Compare(version, v.AtOrAbove) >= 0)).ToList();
            if (hits.Count == 0)
            {
                continue;
            }

            var worst = hits.OrderBy(h => h.Severity switch { "critical" => 0, "high" => 1, "medium" => 2, _ => 3 }).First();
            findings.Add(new SiteFinding(SiteFindingSeverity.Warning, $"{name} {version} has known vulnerabilities ({hits.Count}, up to {worst.Severity}).",
                $"In {path}. {(worst.Summary.Length > 0 ? worst.Summary.TrimEnd('.') + ". " : "")}Update it if the prototype will be shared widely.", worst.Link));
        }

        return findings;
    }

    private static IEnumerable<string> Versions(IReadOnlyList<Regex> patterns, string text)
    {
        foreach (var pattern in patterns)
        {
            Match match;
            try
            {
                match = pattern.Match(text);
            }
            catch (RegexMatchTimeoutException)
            {
                continue;
            }

            if (match.Success && match.Groups.Count > 1 && match.Groups[1].Value.Length > 0)
            {
                yield return match.Groups[1].Value;
            }
        }
    }

    /// <summary>Compares versions like retire.js: numbers as numbers, a pre-release (1.2.0-beta) before its release.</summary>
    internal static int Compare(string a, string b)
    {
        var x = a.Split('.', '-', '_');
        var y = b.Split('.', '-', '_');
        for (var i = 0; i < Math.Max(x.Length, y.Length); i++)
        {
            if (i >= x.Length)
            {
                return long.TryParse(y[i], out _) ? -1 : 1; // 1.2 < 1.2.1, but 1.2 > 1.2-beta
            }

            if (i >= y.Length)
            {
                return long.TryParse(x[i], out _) ? 1 : -1;
            }

            var (xn, yn) = (long.TryParse(x[i], out var xv), long.TryParse(y[i], out var yv));
            var c = xn && yn ? xv.CompareTo(yv) : xn ? 1 : yn ? -1 : string.CompareOrdinal(x[i], y[i]);
            if (c != 0)
            {
                return c;
            }
        }

        return 0;
    }
}
