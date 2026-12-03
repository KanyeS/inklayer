namespace Inklayer.Api.Features.Sites;

internal static class SiteSetup
{
    public static IServiceCollection AddInklayerSites(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<SiteOptions>(configuration.GetSection(SiteOptions.SectionName));
        services.AddHttpClient(WebRiskLookup.ClientName, c => c.Timeout = TimeSpan.FromSeconds(10));
        services.AddHttpClient(RetireDatabase.ClientName, c => c.Timeout = TimeSpan.FromSeconds(20));
        services.AddSingleton<RetireDatabase>();
        services.AddSingleton<ISiteThreatLookup, WebRiskLookup>();
        services.AddSingleton<SiteScanner>();
        services.AddSingleton<SiteUploadTokens>();
        return services;
    }
}
