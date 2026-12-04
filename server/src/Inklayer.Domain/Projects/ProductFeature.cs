namespace Inklayer.Domain.Projects;

/// <summary>
/// A named part of a product, such as Checkout in Shop. Comments on pages whose address matches one of its
/// <see cref="UrlPatterns"/> are put in it when they're made (the most specific pattern wins); people can also pick one.
/// Docs in the product's space can belong to one too.
/// </summary>
public sealed class ProductFeature
{
    public const int MaxNameLength = 100;
    public const int MaxPatterns = 50;
    public const int MaxPatternLength = 500;

    public Guid Id { get; init; } = Guid.CreateVersion7();

    public required Guid ProjectId { get; init; }

    public required Guid OrganizationId { get; init; }

    public required string Name { get; set; }

    /// <summary>Page addresses that belong to it, with <c>*</c> for any run of characters (see <see cref="FeaturePatterns"/>).</summary>
    public IReadOnlyList<string> UrlPatterns { get; set; } = [];

    /// <summary>Paths in the product's repository that belong to it, as globs (<c>src/checkout/**</c>). For linking work to features later.</summary>
    public IReadOnlyList<string> RepoPaths { get; set; } = [];

    /// <summary>When true, only people granted access to the feature itself (and Admins) see it; grants on the product don't reach it.</summary>
    public bool IsRestricted { get; set; }

    public DateTime CreatedAt { get; init; }
}

/// <summary>
/// Matching page addresses against features' URL patterns. A pattern is an address with <c>*</c> standing for any run of
/// characters, compared without case: <c>https://shop.example.com/checkout*</c>. Without <c>://</c> it matches any scheme,
/// so <c>shop.example.com/checkout*</c> is the same. A pattern matches the whole address, so add <c>*</c> at the end for
/// the pages under it. When several features match, the pattern with the most characters that aren't <c>*</c> wins.
/// </summary>
public static class FeaturePatterns
{
    /// <summary>The pattern cleaned up for storing (trimmed), or null with <paramref name="error"/> if it can't be used.</summary>
    public static string? Normalize(string? pattern, out string? error)
    {
        error = null;
        var trimmed = pattern?.Trim() ?? "";
        if (trimmed.Length == 0)
        {
            return null;
        }

        if (trimmed.Length > ProductFeature.MaxPatternLength)
        {
            error = $"A pattern is at most {ProductFeature.MaxPatternLength} characters.";
            return null;
        }

        if (trimmed.Replace("*", "", StringComparison.Ordinal).Length == 0)
        {
            error = "A pattern needs more than *: give at least a site, like example.com/*.";
            return null;
        }

        return trimmed;
    }

    /// <summary>Whether <paramref name="pattern"/> matches the page address <paramref name="url"/>.</summary>
    public static bool Matches(string pattern, string url)
    {
        ArgumentNullException.ThrowIfNull(pattern);
        ArgumentNullException.ThrowIfNull(url);
        var subject = pattern.Contains("://", StringComparison.Ordinal) ? url : WithoutScheme(url);
        return Glob(pattern.AsSpan(), subject.AsSpan());
    }

    /// <summary>How specific a pattern is: its characters other than <c>*</c>.</summary>
    public static int Specificity(string pattern) => pattern.Count(c => c != '*');

    /// <summary>
    /// The feature whose patterns best match <paramref name="url"/>: the most specific matching pattern, then the feature
    /// made first. Null when none match.
    /// </summary>
    public static ProductFeature? Best(IEnumerable<ProductFeature> features, string url) =>
        features
            .SelectMany(f => f.UrlPatterns.Where(p => Matches(p, url)).Select(p => (Feature: f, Score: Specificity(p))))
            .OrderByDescending(x => x.Score).ThenBy(x => x.Feature.CreatedAt).ThenBy(x => x.Feature.Id)
            .Select(x => x.Feature)
            .FirstOrDefault();

    private static string WithoutScheme(string url)
    {
        var at = url.IndexOf("://", StringComparison.Ordinal);
        return at >= 0 ? url[(at + 3)..] : url;
    }

    /// <summary><c>*</c> matches any run of characters (none included); everything else matches itself, ignoring case.</summary>
    private static bool Glob(ReadOnlySpan<char> pattern, ReadOnlySpan<char> text)
    {
        int p = 0, t = 0, star = -1, mark = 0;
        while (t < text.Length)
        {
            if (p < pattern.Length && pattern[p] == '*')
            {
                star = p++;
                mark = t;
            }
            else if (p < pattern.Length && char.ToLowerInvariant(pattern[p]) == char.ToLowerInvariant(text[t]))
            {
                p++;
                t++;
            }
            else if (star >= 0)
            {
                p = star + 1;
                t = ++mark;
            }
            else
            {
                return false;
            }
        }

        while (p < pattern.Length && pattern[p] == '*')
        {
            p++;
        }

        return p == pattern.Length;
    }
}
