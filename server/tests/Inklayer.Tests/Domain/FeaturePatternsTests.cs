using Inklayer.Domain.Projects;

namespace Inklayer.Tests.Domain;

public sealed class FeaturePatternsTests
{
    [Theory]
    [InlineData("https://shop.example.com/checkout*", "https://shop.example.com/checkout/pay", true)]
    [InlineData("https://shop.example.com/checkout*", "https://shop.example.com/cart", false)]
    [InlineData("shop.example.com/checkout*", "http://shop.example.com/checkout", true)] // no scheme: any scheme
    [InlineData("SHOP.example.com/Checkout*", "https://shop.example.com/checkout", true)] // case doesn't matter
    [InlineData("*.example.com/admin/*", "https://eu.example.com/admin/users", true)]
    [InlineData("shop.example.com/checkout", "https://shop.example.com/checkout/pay", false)] // the whole address
    [InlineData("shop.example.com/*/settings", "https://shop.example.com/a/b/settings", true)]
    public void Patterns_match_whole_addresses_with_stars(string pattern, string url, bool expected) =>
        Assert.Equal(expected, FeaturePatterns.Matches(pattern, url));

    [Fact]
    public void The_most_specific_pattern_wins()
    {
        var shop = Feature("Shop", "shop.example.com/*");
        var checkout = Feature("Checkout", "shop.example.com/checkout*");
        Assert.Equal(checkout, FeaturePatterns.Best([shop, checkout], "https://shop.example.com/checkout/pay"));
        Assert.Equal(shop, FeaturePatterns.Best([shop, checkout], "https://shop.example.com/cart"));
        Assert.Null(FeaturePatterns.Best([shop, checkout], "https://other.example.com/"));
    }

    [Theory]
    [InlineData("  example.com/*  ", "example.com/*", null)]
    [InlineData("", null, null)]
    [InlineData("**", null, "A pattern needs more than *: give at least a site, like example.com/*.")]
    public void Patterns_are_cleaned_and_checked(string input, string? expected, string? error)
    {
        Assert.Equal(expected, FeaturePatterns.Normalize(input, out var problem));
        Assert.Equal(error, problem);
    }

    private static ProductFeature Feature(string name, params string[] patterns) =>
        new() { ProjectId = Guid.Empty, OrganizationId = Guid.Empty, Name = name, UrlPatterns = patterns };
}
