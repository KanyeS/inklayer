using System.IO.Compression;

namespace Inklayer.Api.Features.Sites;

/// <summary>Something the checks at upload found. <see cref="Severity"/> is one of <see cref="SiteFindingSeverity"/>.</summary>
public sealed record SiteFinding(string Severity, string Title, string? Detail = null, string? Link = null);

public static class SiteFindingSeverity
{
    /// <summary>The upload is refused: nothing is stored.</summary>
    public const string Refused = "refused";

    /// <summary>Stored, but never served (see <c>SiteScanStatuses.Blocked</c>).</summary>
    public const string Blocked = "blocked";

    public const string Warning = "warning";

    public const string Info = "info";
}

/// <summary>A file of the upload, written to a scratch file under a name of the server's own (never the zip's path).</summary>
internal sealed record SiteFile(string Path, string DiskPath, long Size);

/// <param name="Names">Every name in the zip after the top folder was taken off, including files that weren't kept (dotfiles), for the checks.</param>
internal sealed record SiteExtraction(IReadOnlyList<SiteFile> Files, IReadOnlyList<string> Names, List<SiteFinding> Findings)
{
    public bool Refused => Findings.Any(f => f.Severity == SiteFindingSeverity.Refused);
}

/// <summary>
/// Unpacks an uploaded site zip safely: limits on entries and sizes (counted as bytes are read, not as the zip claims),
/// no absolute or <c>..</c> paths, no links, no duplicates. Files go to scratch files named by number, so nothing in the zip
/// decides where anything is written. A single top folder (as when a <c>dist</c> folder is zipped) is taken off.
/// </summary>
internal static class SiteArchive
{
    public const int MaxEntries = 2000;
    public const long MaxTotalBytes = 100L * 1024 * 1024;
    public const long MaxFileBytes = 20L * 1024 * 1024;
    public const int MaxPathLength = 200;

    private static readonly string[] Junk = ["__MACOSX/", ".DS_Store", "Thumbs.db", "desktop.ini"];

    public static SiteExtraction Extract(string zipPath, string scratchDir)
    {
        var findings = new List<SiteFinding>();
        ZipArchive zip;
        try
        {
            zip = ZipFile.OpenRead(zipPath);
        }
        catch (InvalidDataException)
        {
            return Refuse("That isn't a zip file.", "Zip the built site's folder (for Vite, the dist folder) and upload the .zip.");
        }

        using (zip)
        {
            if (zip.Entries.Count > MaxEntries)
            {
                return Refuse($"The zip has more than {MaxEntries} files.", "Upload only the built site, not node_modules or source files.");
            }

            var entries = new List<(string Name, ZipArchiveEntry Entry)>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var entry in zip.Entries)
            {
                var name = entry.FullName.Replace('\\', '/');
                if (name.EndsWith('/') || Junk.Any(j => name.StartsWith(j, StringComparison.Ordinal) || name.EndsWith("/" + j, StringComparison.Ordinal) || name == j))
                {
                    continue;
                }

                if (!IsSafePath(name))
                {
                    return Refuse("The zip has a file with an unsafe name.", $"\"{Shorten(name)}\": names must be relative paths, without \"..\".");
                }

                // Unix file type in the high bits of the external attributes: 0xA000 is a symbolic link.
                if (((entry.ExternalAttributes >> 16) & 0xF000) == 0xA000)
                {
                    return Refuse("The zip contains a link.", $"\"{Shorten(name)}\" is a symbolic link. Zip the files themselves.");
                }

                if (!seen.Add(name))
                {
                    return Refuse("The zip has the same file twice.", $"\"{Shorten(name)}\" (names are compared ignoring case).");
                }

                entries.Add((name, entry));
            }

            var top = TopFolder(entries.Select(e => e.Name).ToList());
            if (top is not null)
            {
                entries = [.. entries.Select(e => (e.Name[top.Length..], e.Entry))];
            }

            var names = entries.Select(e => e.Name).ToList();
            var files = new List<SiteFile>();
            long total = 0;
            var buffer = new byte[81920];
            foreach (var (name, entry) in entries)
            {
                if (IsHidden(name))
                {
                    continue; // dotfiles and dot-folders (.env, .git) are never served; the checks warn about .env
                }

                if (name.Length > MaxPathLength)
                {
                    return Refuse("A file's path is too long.", $"\"{Shorten(name)}\": paths can be at most {MaxPathLength} characters.");
                }

                var disk = Path.Combine(scratchDir, $"{files.Count}.bin");
                long size = 0;
                using (var input = entry.Open())
                using (var output = File.Create(disk))
                {
                    int read;
                    while ((read = input.Read(buffer)) > 0)
                    {
                        size += read;
                        total += read;
                        if (size > MaxFileBytes)
                        {
                            return Refuse($"\"{Shorten(name)}\" is larger than {MaxFileBytes / 1024 / 1024} MB.", "Hosted sites are for prototypes: keep big videos and downloads elsewhere.");
                        }

                        if (total > MaxTotalBytes)
                        {
                            return Refuse($"The site is larger than {MaxTotalBytes / 1024 / 1024} MB unzipped.", "Upload only the built site, without source maps or big media if you can.");
                        }

                        output.Write(buffer, 0, read);
                    }
                }

                files.Add(new SiteFile(name, disk, size));
            }

            return new SiteExtraction(files, names, findings);
        }

        static SiteExtraction Refuse(string title, string detail) =>
            new([], [], [new SiteFinding(SiteFindingSeverity.Refused, title, detail)]);
    }

    /// <summary>A relative path of plain segments: no leading slash, drive, empty, "." or ".." segment, or control characters.</summary>
    internal static bool IsSafePath(string name) =>
        name.Length > 0 && !name.StartsWith('/') && !name.Contains(':') && !name.Any(char.IsControl)
        && name.Split('/').All(s => s.Length > 0 && s != "." && s != "..");

    /// <summary>Under a dot-folder or a dotfile, apart from <c>.well-known</c>.</summary>
    internal static bool IsHidden(string path) => path.Split('/').Any(s => s.StartsWith('.') && s != ".well-known");

    /// <summary>The folder every file is in, with its slash, when there's no index.html at the top already; otherwise null.</summary>
    private static string? TopFolder(List<string> names)
    {
        if (names.Count == 0 || names.Contains("index.html", StringComparer.OrdinalIgnoreCase))
        {
            return null;
        }

        var first = names[0];
        var slash = first.IndexOf('/', StringComparison.Ordinal);
        if (slash < 0)
        {
            return null;
        }

        var prefix = first[..(slash + 1)];
        return names.All(n => n.StartsWith(prefix, StringComparison.Ordinal) && n.Length > prefix.Length) ? prefix : null;
    }

    private static string Shorten(string name) => name.Length > 80 ? name[..77] + "…" : name;
}
