using Pinmeld.Api.Auth;
using Pinmeld.Domain.Users;
using Pinmeld.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Pinmeld.Api.Access;

/// <summary>The signed-in user for this request, from either the session cookie or a bearer token. Scoped per request.</summary>
public sealed class CurrentUser(IHttpContextAccessor http, PinmeldDbContext db)
{
    private User? _user;

    public Guid? Id =>
        http.HttpContext?.User.FindFirst(PinmeldClaims.Subject)?.Value is { } sub && Guid.TryParse(sub, out var id) ? id : null;

    /// <summary>The OAuth client the request's token was issued to (the extension, the review helper, an MCP app); null for the browser session.</summary>
    public string? ClientId => http.HttpContext?.User.FindFirst(OpenIddict.Abstractions.OpenIddictConstants.Claims.ClientId)?.Value;

    /// <summary>Loads the user record (once per request). It is null when anonymous or the account no longer exists.</summary>
    public async Task<User?> GetAsync(CancellationToken cancellationToken)
    {
        if (_user is null && Id is { } id)
        {
            _user = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.Id == id, cancellationToken);
        }

        return _user;
    }
}
