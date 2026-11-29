using Inklayer.Domain.Storage;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Inklayer.Infrastructure.Persistence.Configurations;

internal sealed class StoredObjectConfiguration : IEntityTypeConfiguration<StoredObject>
{
    public void Configure(EntityTypeBuilder<StoredObject> builder)
    {
        builder.HasKey(o => o.Id);
        builder.Property(o => o.StorageKey).HasMaxLength(StoredObject.MaxKeyLength);
        builder.Property(o => o.Kind).HasMaxLength(32);
        builder.Property(o => o.ContentType).HasMaxLength(64);
        builder.HasIndex(o => o.StorageKey).IsUnique();
        builder.HasIndex(o => new { o.OrganizationId, o.Size });
        builder.HasIndex(o => new { o.Kind, o.Size });
        builder.HasIndex(o => o.AnnotationId);
        builder.HasIndex(o => o.DocId);
    }
}
