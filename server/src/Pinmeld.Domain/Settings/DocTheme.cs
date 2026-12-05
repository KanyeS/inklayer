using Pinmeld.Domain.Docs;

namespace Pinmeld.Domain.Settings;

/// <summary>
/// How docs look where they haven't chosen for themselves: the colours offered in the icon picker, and a default icon and
/// colour for each kind of thing (docs, boards, kanbans, hosted sites, and comments and tags on the graph). An
/// organisation can set its own; anything it leaves out comes from the instance's (set by instance administrators), and
/// anything that leaves out comes from the apps' built-in look.
/// </summary>
/// <param name="Palette">The colours offered in the icon picker, in order (<c>#rrggbb</c>); null to inherit.</param>
/// <param name="Icons">A Lucide icon name per kind (see <see cref="Kinds"/>); kinds not listed inherit.</param>
/// <param name="Colors">A <c>#rrggbb</c> colour per kind; kinds not listed inherit.</param>
public sealed record DocTheme(IReadOnlyList<string>? Palette = null, IReadOnlyDictionary<string, string>? Icons = null, IReadOnlyDictionary<string, string>? Colors = null)
{
    /// <summary>The kinds a theme sets defaults for.</summary>
    public static readonly IReadOnlyList<string> Kinds = ["doc", "board", "kanban", "site", "comment", "tag"];

    /// <summary>The most colours a palette may offer.</summary>
    public const int MaxPaletteColors = 24;

    /// <summary>Whether it sets nothing at all (everything inherits).</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public bool IsEmpty => Palette is null && (Icons is null || Icons.Count == 0) && (Colors is null || Colors.Count == 0);

    /// <summary>
    /// The theme as stored: icon names and colours checked and lower-cased, blank entries dropped (they inherit), and an
    /// empty palette treated as none. Null when it sets nothing. An error, and null, if anything is malformed.
    /// </summary>
    public static DocTheme? Normalize(DocTheme? theme, out string? error)
    {
        error = null;
        if (theme is null)
        {
            return null;
        }

        List<string>? palette = null;
        if (theme.Palette is { Count: > 0 })
        {
            if (theme.Palette.Count > MaxPaletteColors)
            {
                error = $"A palette can have at most {MaxPaletteColors} colours.";
                return null;
            }

            palette = [];
            foreach (var raw in theme.Palette)
            {
                var color = DocAppearance.NormalizeColor(raw, out error);
                if (error is not null)
                {
                    return null;
                }

                if (color is not null && !palette.Contains(color))
                {
                    palette.Add(color);
                }
            }

            palette = palette.Count > 0 ? palette : null;
        }

        var icons = PerKind(theme.Icons, raw => (DocAppearance.NormalizeIcon(raw, out var e), e), ref error);
        var colors = error is null ? PerKind(theme.Colors, raw => (DocAppearance.NormalizeColor(raw, out var e), e), ref error) : null;
        if (error is not null)
        {
            return null;
        }

        var normalized = new DocTheme(palette, icons, colors);
        return normalized.IsEmpty ? null : normalized;
    }

    private static Dictionary<string, string>? PerKind(IReadOnlyDictionary<string, string>? values, Func<string, (string? Value, string? Error)> normalize, ref string? error)
    {
        if (values is null)
        {
            return null;
        }

        var result = new Dictionary<string, string>();
        foreach (var (kind, raw) in values)
        {
            if (!Kinds.Contains(kind))
            {
                error = $"\"{kind}\" isn't one of: {string.Join(", ", Kinds)}.";
                return null;
            }

            var (value, e) = normalize(raw);
            if (e is not null)
            {
                error = e;
                return null;
            }

            if (value is not null)
            {
                result[kind] = value;
            }
        }

        return result.Count > 0 ? result : null;
    }
}
