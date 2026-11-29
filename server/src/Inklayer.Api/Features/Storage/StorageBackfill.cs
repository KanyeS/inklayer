using System.Text.RegularExpressions;
using Inklayer.Api.Features.Media;
using Inklayer.Domain.Settings;
using Inklayer.Domain.Storage;
using Inklayer.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Inklayer.Api.Features.Storage;

/// <summary>
/// Once per server: gives every file stored before storage was tracked its <see cref="StoredObject"/> row: comments' files from
/// their media rows, boards' pictures from their keys, and anything else as unattached, so it can be found and deleted.
/// </summary>
internal sealed partial class StorageBackfill(IServiceScopeFactory scopes, TimeProvider clock, ILogger<StorageBackfill> logger) : BackgroundService
{
    /// <summary>Files newer than this are left alone: they may be an upload whose row is about to be written.</summary>
    private static readonly TimeSpan Settle = TimeSpan.FromHours(1);

    [GeneratedRegex("^boards/([0-9a-f]{32})/")]
    private static partial Regex BoardKey();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<InklayerDbContext>();
            if (await db.InstanceSettings.AnyAsync(s => s.Key == InstanceSetting.StorageBackfilled, stoppingToken))
            {
                return;
            }

            var store = scope.ServiceProvider.GetRequiredService<IMediaStore>();
            var added = await RunAsync(db, store, clock.GetUtcNow().UtcDateTime, stoppingToken);
            db.InstanceSettings.Add(new InstanceSetting { Key = InstanceSetting.StorageBackfilled, Value = added.ToString(System.Globalization.CultureInfo.InvariantCulture), UpdatedAt = clock.GetUtcNow().UtcDateTime });
            await db.SaveChangesAsync(stoppingToken);
            scope.ServiceProvider.GetRequiredService<StorageMeter>().Invalidate();
            Log.Backfilled(logger, added);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            Log.Failed(logger, ex); // tried again at the next start
        }
    }

    /// <summary>Adds the missing rows; returns how many. Files written after <paramref name="now"/> less an hour are skipped.</summary>
    internal static async Task<int> RunAsync(InklayerDbContext db, IMediaStore store, DateTime now, CancellationToken ct)
    {
        var known = (await db.StoredObjects.AsNoTracking().Select(o => o.StorageKey).ToListAsync(ct)).ToHashSet(StringComparer.Ordinal);
        var added = 0;

        var media = await db.AnnotationMedia.AsNoTracking()
            .Join(db.Annotations, m => m.AnnotationId, a => a.Id, (m, a) => new { m.StorageKey, m.Kind, m.Size, m.ContentType, m.CreatedAt, a.Id, a.OrganizationId, a.ProjectId, a.AuthorUserId })
            .ToListAsync(ct);
        var mediaKeys = media.Select(m => m.StorageKey).ToHashSet(StringComparer.Ordinal);
        foreach (var m in media.Where(m => known.Add(m.StorageKey)))
        {
            db.StoredObjects.Add(new StoredObject
            {
                StorageKey = m.StorageKey, Kind = StoredObjectKinds.ForComment(m.Kind), Size = m.Size, ContentType = m.ContentType, OrganizationId = m.OrganizationId,
                ProjectId = m.ProjectId, AnnotationId = m.Id, UploadedByUserId = m.AuthorUserId, CreatedAt = m.CreatedAt,
            });
            added++;
        }

        await db.SaveChangesAsync(ct);

        var boards = await db.Docs.AsNoTracking().Select(d => new { d.Id, d.OrganizationId, d.CreatedByUserId }).ToDictionaryAsync(d => d.Id.ToString("N"), ct);
        var cutoff = now - Settle;
        await foreach (var (key, size, modified) in store.ListAsync("", ct))
        {
            if (modified > cutoff || known.Contains(key) || mediaKeys.Contains(key) || key.Length > StoredObject.MaxKeyLength)
            {
                continue;
            }

            known.Add(key);
            var board = BoardKey().Match(key) is { Success: true } match && boards.TryGetValue(match.Groups[1].Value, out var b) ? b : null;
            db.StoredObjects.Add(new StoredObject
            {
                StorageKey = key, Kind = board is null ? StoredObjectKinds.Unattached : StoredObjectKinds.BoardImage, Size = size,
                OrganizationId = board?.OrganizationId, DocId = board?.Id, CreatedAt = modified,
                ContentType = Path.GetExtension(key) switch { ".png" => "image/png", ".jpg" => "image/jpeg", ".webp" => "image/webp", ".gif" => "image/gif", _ => "" },
            });
            added++;
            if (added % 500 == 0)
            {
                await db.SaveChangesAsync(ct);
            }
        }

        await db.SaveChangesAsync(ct);
        return added;
    }

    private static partial class Log
    {
        [LoggerMessage(Level = LogLevel.Information, Message = "Storage tracking: recorded {Count} files that were stored before it")]
        public static partial void Backfilled(ILogger logger, int count);

        [LoggerMessage(Level = LogLevel.Warning, Message = "Storage tracking couldn't record the files already stored; it will try again at the next start")]
        public static partial void Failed(ILogger logger, Exception ex);
    }
}
