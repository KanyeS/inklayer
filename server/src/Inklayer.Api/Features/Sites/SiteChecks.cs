using System.Text.RegularExpressions;

namespace Inklayer.Api.Features.Sites;

/// <summary>
/// The checks at upload that need nothing from outside: is this a built site that can run as plain files (not source code or
/// a server app), and what will likely not work once hosted (calls to localhost, backends, secret keys). Also finds the
/// hosts outside Inklayer the site refers to, which its CSP allows and the scanner checks.
/// </summary>
internal static partial class SiteChecks
{
    public const int MaxExternalHosts = 100;

    private static readonly string[] TextExtensions = [".html", ".htm", ".js", ".mjs", ".cjs", ".css", ".json", ".svg", ".webmanifest", ".txt", ".xml"];

    /// <summary>Files at the top that only run on a server.</summary>
    private static readonly string[] ServerFiles =
        ["server.js", "server.mjs", "server.cjs", "server.ts", "app.py", "main.py", "manage.py", "wsgi.py", "requirements.txt", "go.mod", "Gemfile", "composer.json"];

    /// <summary>Hosts of backends a prototype may call: they need keys and a set-up of their own, which a hosted copy may not have.</summary>
    private static readonly (string Host, string Name)[] Backends =
    [
        ("supabase.co", "Supabase"), ("supabase.in", "Supabase"), ("firebaseio.com", "Firebase"), ("firestore.googleapis.com", "Firebase"),
        ("identitytoolkit.googleapis.com", "Firebase sign-in"), ("api.openai.com", "OpenAI"), ("api.anthropic.com", "Anthropic"),
        ("generativelanguage.googleapis.com", "Google Gemini"), ("convex.cloud", "Convex"), ("appwrite.io", "Appwrite"),
        ("clerk.accounts.dev", "Clerk"), ("auth0.com", "Auth0"), ("pocketbase.io", "PocketBase"), ("neon.tech", "Neon"),
    ];

    public static bool IsText(string path) => TextExtensions.Contains(Path.GetExtension(path).ToLowerInvariant());

    /// <summary>
    /// Refusals for uploads that can't work as a hosted site, and warnings for what may not work. <paramref name="names"/> is
    /// every name in the zip (with dotfiles); <paramref name="texts"/> the text files that were kept, by path.
    /// </summary>
    public static List<SiteFinding> Preflight(IReadOnlyList<string> names, IReadOnlyDictionary<string, string> texts)
    {
        var findings = new List<SiteFinding>();
        bool Has(string top) => names.Any(n => n.Equals(top, StringComparison.OrdinalIgnoreCase) || n.StartsWith(top + "/", StringComparison.OrdinalIgnoreCase));

        if (!names.Contains("index.html", StringComparer.OrdinalIgnoreCase))
        {
            findings.Add(Has("package.json") || Has("src") || Has("node_modules")
                ? new SiteFinding(SiteFindingSeverity.Refused, "This looks like source code, not a build.",
                    "Build the site first (for Vite: npm run build) and zip the folder it makes (dist), which has an index.html at the top.")
                : new SiteFinding(SiteFindingSeverity.Refused, "There's no index.html at the top of the zip.",
                    "Hosted sites start at index.html. Zip the built site's folder (for Vite: dist)."));
        }

        if (Has(".next"))
        {
            findings.Add(new SiteFinding(SiteFindingSeverity.Refused, "This is a Next.js server build.",
                "It needs a Node server to run. Set output: 'export' in next.config, build again, and upload the out folder."));
        }

        var server = names.Where(n => !n.Contains('/') && (ServerFiles.Contains(n, StringComparer.OrdinalIgnoreCase) || n.EndsWith(".php", StringComparison.OrdinalIgnoreCase)))
            .Concat(names.Where(n => n.StartsWith("api/", StringComparison.OrdinalIgnoreCase)
                && Path.GetExtension(n).ToLowerInvariant() is ".ts" or ".py" or ".go" or ".php" or ".rb"))
            .Take(3).ToList();
        if (server.Count > 0)
        {
            findings.Add(new SiteFinding(SiteFindingSeverity.Refused, "The zip has server code.",
                $"{string.Join(", ", server)}: hosted sites are plain files run in the browser, with no server of their own. Upload only the built site."));
        }

        var env = names.Where(n => Path.GetFileName(n).StartsWith(".env", StringComparison.OrdinalIgnoreCase)).Take(3).ToList();
        if (env.Count > 0)
        {
            findings.Add(new SiteFinding(SiteFindingSeverity.Warning, "The zip has .env files.",
                $"{string.Join(", ", env)}: these often hold secrets. They weren't stored or served, but don't share zips with them in."));
        }

        var local = texts.Where(t => !t.Key.EndsWith(".map", StringComparison.Ordinal) && Localhost().IsMatch(t.Value)).Select(t => t.Key).Take(3).ToList();
        if (local.Count > 0)
        {
            findings.Add(new SiteFinding(SiteFindingSeverity.Warning, "The site calls a server on your own computer.",
                $"{string.Join(", ", local)} mention localhost. Those calls will fail for everyone else, so parts of the site may not work."));
        }

        var backends = Backends.Where(b => texts.Values.Any(t => t.Contains(b.Host, StringComparison.OrdinalIgnoreCase))).Select(b => b.Name).Distinct().ToList();
        if (backends.Count > 0)
        {
            findings.Add(new SiteFinding(SiteFindingSeverity.Warning, $"The site uses {string.Join(", ", backends)}.",
                "Calls to it may fail from the hosted copy (keys, allowed addresses or sign-in may not be set up for it), and any keys in the files are visible to everyone who opens the site."));
        }

        var secrets = texts.Where(t => SecretKey().IsMatch(t.Value)).Select(t => t.Key).Take(3).ToList();
        if (secrets.Count > 0)
        {
            findings.Add(new SiteFinding(SiteFindingSeverity.Warning, "The site's files seem to contain a secret key.",
                $"{string.Join(", ", secrets)}: something that looks like a secret API key (OpenAI, Anthropic, Stripe or AWS). Everyone who opens the site can read it. Revoke it, and keep keys out of front-end code."));
        }

        return findings;
    }

    /// <summary>
    /// The hosts outside Inklayer that the site's files name (in http and https addresses), lowercase, at most
    /// <see cref="MaxExternalHosts"/>. Never <paramref name="ownHosts"/>, localhost or IP addresses: the CSP built from these must
    /// never let the site reach Inklayer itself.
    /// </summary>
    public static List<string> ExternalHosts(IReadOnlyDictionary<string, string> texts, IReadOnlyCollection<string> ownHosts)
    {
        var hosts = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var (path, text) in texts)
        {
            if (path.EndsWith(".map", StringComparison.Ordinal))
            {
                continue;
            }

            foreach (Match m in Address().Matches(text))
            {
                var host = m.Groups[1].Value.ToLowerInvariant().TrimEnd('.');
                if (IsAllowedHost(host, ownHosts))
                {
                    hosts.Add(host);
                }
            }
        }

        return [.. hosts.Take(MaxExternalHosts)];
    }

    /// <summary>A public DNS name that isn't Inklayer's own (nor a subdomain of it), localhost or an IP address.</summary>
    internal static bool IsAllowedHost(string host, IReadOnlyCollection<string> ownHosts) =>
        HostName().IsMatch(host)
        && !host.EndsWith(".localhost", StringComparison.Ordinal) && host != "localhost"
        && !System.Net.IPAddress.TryParse(host, out _)
        && !ownHosts.Any(own => host == own || host.EndsWith("." + own, StringComparison.Ordinal));

    [GeneratedRegex(@"\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d{2,5})?\b", RegexOptions.IgnoreCase, matchTimeoutMilliseconds: 2000)]
    private static partial Regex Localhost();

    [GeneratedRegex(@"\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_\-]{32,}|sk_live_[A-Za-z0-9]{20,}|rk_live_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b", RegexOptions.None, matchTimeoutMilliseconds: 2000)]
    private static partial Regex SecretKey();

    [GeneratedRegex(@"https?://([a-zA-Z0-9](?:[a-zA-Z0-9\-]{0,62}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9\-]{0,62}[a-zA-Z0-9])?)+)", RegexOptions.None, matchTimeoutMilliseconds: 5000)]
    private static partial Regex Address();

    [GeneratedRegex(@"^(?=.{1,253}$)[a-z0-9](?:[a-z0-9\-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9\-]{0,62}[a-z0-9])?)*\.[a-z]{2,63}$")]
    private static partial Regex HostName();
}
