using System.Text.RegularExpressions;

namespace Inklayer.Api.Features.Diagrams;

/// <summary>One ```mermaid block in a doc.</summary>
/// <param name="Number">Which diagram it is in the doc, from 1.</param>
/// <param name="FirstLine">The doc line (from 1) of the diagram's first line of text, just after the opening fence.</param>
/// <param name="Source">The diagram's text.</param>
public sealed record DiagramBlock(int Number, int FirstLine, string Source);

/// <summary>
/// Finds the mermaid diagrams in a doc's markdown as markdown-it (the viewer) reads them: a ```mermaid (or ~~~mermaid)
/// fence closed by one at least as long, of the same character. Mermaid blocks inside other fenced code aren't diagrams.
/// The viewer's editor does the same (packages/docs/src/editor/diagramPreview.ts).
/// </summary>
public static partial class DiagramBlocks
{
    public static IReadOnlyList<DiagramBlock> Find(string markdown)
    {
        var blocks = new List<DiagramBlock>();
        var lines = markdown.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');
        string? mermaidFence = null;
        string? otherFence = null;
        var start = 0;
        for (var i = 0; i < lines.Length; i++)
        {
            var line = lines[i];
            if (mermaidFence is not null || otherFence is not null)
            {
                var open = mermaidFence ?? otherFence!;
                var close = Close().Match(line);
                if (close.Success && close.Groups[1].Value[0] == open[0] && close.Groups[1].Value.Length >= open.Length)
                {
                    if (mermaidFence is not null)
                    {
                        blocks.Add(new DiagramBlock(blocks.Count + 1, start + 1, string.Join('\n', lines[start..i]) + "\n"));
                    }

                    mermaidFence = otherFence = null;
                }

                continue;
            }

            var mermaid = OpenMermaid().Match(line);
            if (mermaid.Success)
            {
                mermaidFence = mermaid.Groups[1].Value;
                start = i + 1;
                continue;
            }

            var fence = OpenAny().Match(line);
            if (fence.Success)
            {
                otherFence = fence.Groups[1].Value;
            }
        }

        return blocks;
    }

    [GeneratedRegex(@"^ {0,3}(`{3,}|~{3,})\s*mermaid\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex OpenMermaid();

    [GeneratedRegex(@"^ {0,3}(`{3,}|~{3,})")]
    private static partial Regex OpenAny();

    [GeneratedRegex(@"^ {0,3}(`{3,}|~{3,})\s*$")]
    private static partial Regex Close();
}
