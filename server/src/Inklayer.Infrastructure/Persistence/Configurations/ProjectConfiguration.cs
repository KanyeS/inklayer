using Inklayer.Domain.Annotations;
using Inklayer.Domain.Authorization;
using Inklayer.Domain.Docs;
using Inklayer.Domain.Organizations;
using Inklayer.Domain.Projects;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Inklayer.Infrastructure.Persistence.Configurations;

internal sealed class ProjectConfiguration : IEntityTypeConfiguration<Project>
{
    public void Configure(EntityTypeBuilder<Project> builder)
    {
        builder.HasKey(p => p.Id);
        builder.Property(p => p.Name).HasMaxLength(200);
        builder.HasIndex(p => p.OrganizationId);
        builder.HasOne<Organization>().WithMany().HasForeignKey(p => p.OrganizationId).OnDelete(DeleteBehavior.Cascade);
    }
}

internal sealed class ProductFeatureConfiguration : IEntityTypeConfiguration<ProductFeature>
{
    /// <summary>Lists of patterns are kept one per line.</summary>
    private static readonly ValueComparer<IReadOnlyList<string>> Lines = new(
        (a, b) => (a ?? Array.Empty<string>()).SequenceEqual(b ?? Array.Empty<string>()),
        v => v.Aggregate(0, (h, s) => HashCode.Combine(h, s.GetHashCode(StringComparison.Ordinal))),
        v => v.ToList());

    public void Configure(EntityTypeBuilder<ProductFeature> builder)
    {
        builder.HasKey(f => f.Id);
        builder.Property(f => f.Name).HasMaxLength(ProductFeature.MaxNameLength);
        builder.Property(f => f.UrlPatterns)
            .HasConversion(v => string.Join('\n', v), v => v.Split('\n', StringSplitOptions.RemoveEmptyEntries), Lines)
            .HasMaxLength(ProductFeature.MaxPatterns * (ProductFeature.MaxPatternLength + 1));
        builder.Property(f => f.RepoPaths)
            .HasConversion(v => string.Join('\n', v), v => v.Split('\n', StringSplitOptions.RemoveEmptyEntries), Lines)
            .HasMaxLength(ProductFeature.MaxPatterns * (ProductFeature.MaxPatternLength + 1));
        builder.HasIndex(f => f.ProjectId);
        builder.HasIndex(f => f.OrganizationId);
        builder.HasOne<Project>().WithMany().HasForeignKey(f => f.ProjectId).OnDelete(DeleteBehavior.Cascade);
    }
}

internal sealed class AudienceConfiguration : IEntityTypeConfiguration<Audience>
{
    public void Configure(EntityTypeBuilder<Audience> builder)
    {
        builder.HasKey(a => new { a.ResourceType, a.ResourceId, a.TeamId });
        builder.Property(a => a.ResourceType).HasConversion<string>().HasMaxLength(16);
        builder.HasIndex(a => a.TeamId);
        builder.HasIndex(a => a.OrganizationId);
        builder.HasOne<Team>().WithMany().HasForeignKey(a => a.TeamId).OnDelete(DeleteBehavior.Cascade);
    }
}
