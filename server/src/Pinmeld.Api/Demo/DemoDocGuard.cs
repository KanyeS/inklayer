using System.Collections.Concurrent;
using System.Text;
using Pinmeld.Domain.Docs;
using YDotNet.Document.Cells;
using YDotNet.Document.Options;
using YDoc = YDotNet.Document.Doc;

namespace Pinmeld.Api.Demo;

/// <summary>
/// The demo's rules for live editing. Docs, kanbans and boards are Yjs documents edited in the browser and sent here as
/// binary updates, which <see cref="DemoSaveGuard"/> never sees as text. So while someone edits, this keeps the server's own
/// copy of each open doc, applies every update to it, reads all its text and refuses an update from a demo user that adds a
/// blocked word, a picture or a link to another website. A refused update isn't stored or sent to anyone; the editor that sent it is told to reload.
/// <para>
/// It also counts each demo user's edits per day (<see cref="DemoOptions.DocEditsPerDay"/>). A singleton; copies of docs
/// nobody has edited for a while are dropped.
/// </para>
/// </summary>
internal sealed class DemoDocGuard(DemoPolicy policy, TimeProvider clock)
{
    /// <summary>Starts the message of every refusal, so the editor knows to stop and reload rather than retry.</summary>
    public const string RefusalPrefix = "Not allowed in the demo: ";

    private static readonly TimeSpan ForgetAfter = TimeSpan.FromMinutes(10);

    private readonly ConcurrentDictionary<Guid, Copy> _copies = new();
    private readonly ConcurrentDictionary<Guid, int> _edits = new();
    private DateTime _editsSince;
    private long _lastSweep;

    /// <summary>The server's copy of one doc, as the updates it accepted made it. Guarded by <see cref="Lock"/>.</summary>
    private sealed class Copy(YDoc doc, string kind)
    {
        public readonly Lock Lock = new();
        public YDoc Doc = doc;
        public readonly string Kind = kind;
        public TextMeasure Measured;
        public long LastUsedTicks;
    }

    /// <summary>What's stored for a doc: its snapshot, the updates after it, and its kind.</summary>
    public sealed record Stored(byte[]? State, IReadOnlyList<byte[]> Updates, string Kind);

    /// <summary>
    /// Checks an update before it's numbered, stored and sent to the others. <paramref name="limitedUserId"/> is null for
    /// people the demo doesn't limit; their updates are still applied, so the copy stays current.
    /// Throws <see cref="DemoRefusedException"/> to refuse.
    /// </summary>
    public async Task CheckUpdateAsync(Guid docId, Guid? limitedUserId, byte[] update, Func<Task<Stored>> load)
    {
        if (!policy.Enabled)
        {
            return;
        }

        Sweep();
        if (limitedUserId is { } userId)
        {
            CountEdit(userId);
        }
        else if (!_copies.ContainsKey(docId))
        {
            return; // nobody limited is editing it yet; it's loaded fresh from the database when someone is
        }

        var copy = await GetAsync(docId, load);
        lock (copy.Lock)
        {
            try
            {
                using (var write = copy.Doc.WriteTransaction())
                {
                    write.ApplyV1(update);
                }

                var text = TextOf(copy.Doc, copy.Kind);
                var measured = policy.Measure(text);
                if (limitedUserId is not null && measured.RefusalComparedTo(copy.Measured) is { } refusal)
                {
                    throw new DemoRefusedException($"{RefusalPrefix}{refusal} Reload to carry on.");
                }

                copy.Measured = measured;
                copy.LastUsedTicks = clock.GetTimestamp();
            }
            catch
            {
                // The copy now has the refused (or unreadable) update in it: drop it, so it's read again from what's stored.
                Forget(docId);
                throw;
            }
        }
    }

    /// <summary>
    /// Checks a snapshot from a demo user: the merged state they send mustn't have more blocked words or pictures than the
    /// doc as the server has accepted it, and nor may the markdown that comes with it (saved for search and history).
    /// </summary>
    public async Task CheckSnapshotAsync(Guid docId, Guid? limitedUserId, byte[] state, string markdown, Func<Task<Stored>> load)
    {
        if (!policy.Enabled || limitedUserId is null)
        {
            return;
        }

        var copy = await GetAsync(docId, load);
        using var sent = Load(new Stored(state, [], copy.Kind));
        var text = TextOf(sent, copy.Kind);
        lock (copy.Lock)
        {
            if (policy.Measure(text).RefusalComparedTo(copy.Measured) is not null
                || policy.Measure(markdown).RefusalComparedTo(copy.Measured) is not null)
            {
                throw new DemoRefusedException($"{RefusalPrefix}this copy has changes the demo doesn't allow. Reload to carry on.");
            }
        }
    }

    /// <summary>Drops the copy of a doc, e.g. after the server changed it itself (a kanban task added through the API).</summary>
    public void Forget(Guid docId)
    {
        if (_copies.TryRemove(docId, out var copy))
        {
            copy.Doc.Dispose();
        }
    }

    /// <summary>Drops every copy and every count, after the demo was reset.</summary>
    public void Clear()
    {
        foreach (var id in _copies.Keys)
        {
            Forget(id);
        }

        _edits.Clear();
    }

    private void CountEdit(Guid userId)
    {
        var dayStart = policy.DayStart();
        if (_editsSince != dayStart)
        {
            _edits.Clear();
            _editsSince = dayStart;
        }

        if (_edits.AddOrUpdate(userId, 1, (_, n) => n + 1) > policy.Options.DocEditsPerDay)
        {
            throw new DemoRefusedException(
                $"{RefusalPrefix}you've reached today's limit of {policy.Options.DocEditsPerDay} edits. It starts again when the demo resets at {policy.ResetAt:HH:mm} UTC.");
        }
    }

    private async Task<Copy> GetAsync(Guid docId, Func<Task<Stored>> load)
    {
        if (_copies.TryGetValue(docId, out var existing))
        {
            return existing;
        }

        var stored = await load();
        var doc = Load(stored);
        var text = TextOf(doc, stored.Kind);
        var copy = new Copy(doc, stored.Kind)
        {
            Measured = policy.Measure(text), LastUsedTicks = clock.GetTimestamp(),
        };
        if (_copies.TryAdd(docId, copy))
        {
            return copy;
        }

        doc.Dispose();
        return _copies[docId];
    }

    private void Sweep()
    {
        var now = clock.GetTimestamp();
        if (clock.GetElapsedTime(Interlocked.Read(ref _lastSweep), now) < TimeSpan.FromMinutes(1))
        {
            return;
        }

        Interlocked.Exchange(ref _lastSweep, now);
        foreach (var (id, copy) in _copies)
        {
            if (clock.GetElapsedTime(copy.LastUsedTicks, now) > ForgetAfter)
            {
                Forget(id);
            }
        }
    }

    /// <summary>The root types of each kind of doc, declared before updates are applied, as the editors declare them.</summary>
    private static readonly Dictionary<string, (string[] Texts, string[] Maps)> Roots = new()
    {
        [DocKinds.Doc] = (["content"], []),
        [DocKinds.Board] = ([], ["cards", "arrows"]),
        [DocKinds.Kanban] = ([], ["columns", "tasks", "relations"]),
    };

    internal static YDoc Load(Stored stored)
    {
        var doc = new YDoc(new DocOptions { Encoding = DocEncoding.Utf16 });
        var (texts, maps) = Roots.GetValueOrDefault(stored.Kind, (["content"], []));
        foreach (var name in texts)
        {
            doc.Text(name);
        }

        foreach (var name in maps)
        {
            doc.Map(name);
        }

        using var write = doc.WriteTransaction();
        if (stored.State is { Length: > 0 } state)
        {
            write.ApplyV1(state);
        }

        foreach (var update in stored.Updates)
        {
            write.ApplyV1(update);
        }

        return doc;
    }

    /// <summary>Every piece of text in the doc, one per line: its text, or every string in its cards, columns and tasks.</summary>
    internal static string TextOf(YDoc doc, string kind)
    {
        var (texts, maps) = Roots.GetValueOrDefault(kind, (["content"], []));
        var all = new StringBuilder();
        var roots = texts.Select(doc.Text).ToList();
        var mapRoots = maps.Select(doc.Map).ToList();
        using var read = doc.ReadTransaction();
        foreach (var text in roots)
        {
            all.AppendLine(text.String(read));
        }

        foreach (var map in mapRoots)
        {
            foreach (var (_, value) in map.Iterate(read))
            {
                Collect(value, read, all, 0);
            }
        }

        return all.ToString();
    }

    private static void Collect(Output? value, YDotNet.Document.Transactions.Transaction read, StringBuilder all, int depth)
    {
        if (value is null || depth > 16)
        {
            return;
        }

        switch (value.Tag)
        {
            case OutputTag.String:
                all.AppendLine(value.String);
                break;
            case OutputTag.Text:
                all.AppendLine(value.Text.String(read));
                break;
            case OutputTag.XmlText:
                all.AppendLine(value.XmlText.String(read));
                break;
            case OutputTag.XmlElement:
                all.AppendLine(value.XmlElement.String(read));
                break;
            case OutputTag.Map:
                foreach (var (_, inner) in value.Map.Iterate(read))
                {
                    Collect(inner, read, all, depth + 1);
                }

                break;
            case OutputTag.Array:
                foreach (var inner in value.Array.Iterate(read))
                {
                    Collect(inner, read, all, depth + 1);
                }

                break;
            case OutputTag.JsonArray:
                foreach (var inner in value.JsonArray)
                {
                    Collect(inner, read, all, depth + 1);
                }

                break;
            case OutputTag.JsonObject:
                foreach (var inner in value.JsonObject.Values)
                {
                    Collect(inner, read, all, depth + 1);
                }

                break;
        }
    }
}
