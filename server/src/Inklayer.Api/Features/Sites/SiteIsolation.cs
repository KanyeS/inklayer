namespace Inklayer.Api.Features.Sites;

/// <summary>
/// The server's part in keeping hosted sites (and any other page on another site) away from Inklayer's API: a request to
/// <c>/api</c> that a browser says comes from another site, or from a sandboxed page (<c>Origin: null</c>), is refused
/// before sign-in runs, unless it carries its own credentials.
/// <para>Hosted sites' CSP already stops their requests in the browser, and their sandbox keeps the session cookie off them;
/// this is the third wall, for a browser that gets either wrong, and it also stops a site navigating the whole tab to an
/// <c>/api</c> address (the one request a SameSite=Lax cookie is still sent with). It closes cross-site request forgery for
/// every other site too.</para>
/// <para>Let through: requests with an <c>Authorization</c> header (a page can't attach someone's token), requests from the
/// browser extension (an <c>Origin</c> of its own, which pages can't send), and the issue trackers' sign-in callbacks, which
/// arrive as navigations from the tracker's site and are protected by their state parameter.</para>
/// </summary>
internal static class SiteIsolation
{
    public static WebApplication UseSiteIsolation(this WebApplication app)
    {
        app.Use(async (context, next) =>
        {
            if (Refuses(context.Request))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                context.Response.Headers.CacheControl = "no-store";
                await context.Response.WriteAsJsonAsync(new { title = "Requests from other sites can't use Inklayer's API with your session." });
                return;
            }

            await next(context);
        });
        return app;
    }

    internal static bool Refuses(HttpRequest request)
    {
        if (!request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase) || request.Headers.Authorization.Count > 0)
        {
            return false;
        }

        var origin = request.Headers.Origin.ToString();
        if (origin.StartsWith("chrome-extension://", StringComparison.OrdinalIgnoreCase) || origin.StartsWith("moz-extension://", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("safari-web-extension://", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        if (origin == "null")
        {
            return true;
        }

        var site = request.Headers["Sec-Fetch-Site"].ToString();
        if (site is not ("cross-site" or "same-site"))
        {
            return false; // same-origin, or typed in / bookmarked ("none"), or a client that isn't a browser
        }

        return !IsTrackerCallback(request);
    }

    /// <summary>GET /api/me/tracker-accounts/{kind}/callback as a navigation.</summary>
    private static bool IsTrackerCallback(HttpRequest request)
    {
        var parts = (request.Path.Value ?? "").Split('/', StringSplitOptions.RemoveEmptyEntries);
        return HttpMethods.IsGet(request.Method) && request.Headers["Sec-Fetch-Mode"] == "navigate"
            && parts is ["api", "me", "tracker-accounts", _, "callback"];
    }
}
