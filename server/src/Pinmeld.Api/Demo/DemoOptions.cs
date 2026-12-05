namespace Pinmeld.Api.Demo;

/// <summary>
/// <c>Pinmeld:Demo</c>: turns the server into a public demo, as on demo.pinmeld.online. Off by default.
/// <list type="bullet">
/// <item>Anyone who signs in joins the demo organisation as a Commenter, so no invitation is needed.</item>
/// <item>Comments can only go on the <see cref="PracticePages"/>. Freehand drawing and uploads (pictures, screenshots,
/// recordings, sites) are turned off, and so are the features that reach other services.</item>
/// <item>Text that people write (comments, replies, docs, kanbans, boards, names) can't contain blocked words.</item>
/// <item>Visitors appear to each other as guests ("Guest 48213"): no names, pictures or email addresses.</item>
/// <item>Each person can make only so many comments, replies, docs and doc edits a day, and so can everyone together.</item>
/// <item>No notification emails are sent.</item>
/// <item>Every day at <see cref="ResetAtUtc"/>, the demo organisation is wiped and its sample data is put back; visitors
/// who haven't been back for <see cref="ForgetVisitorsAfterDays"/> are deleted, and old audit entries too.</item>
/// </list>
/// Instance administrators aren't limited by any of this, so they can still look after the server.
/// </summary>
public sealed class DemoOptions
{
    public const string SectionName = "Pinmeld:Demo";

    public bool Enabled { get; set; }

    public string OrganizationName { get; set; } = "Pinmeld demo";

    public string ProductName { get; set; } = "Pinmeld tour";

    /// <summary>
    /// The only addresses comments can go on, comma-separated. Each is a URL prefix: <c>https://pinmeld.online/</c> allows
    /// every page of that site. The first one is the page the sample comments are on and the one people are sent to.
    /// </summary>
    public string PracticePages { get; set; } = "https://pinmeld.online/try/";

    /// <summary>
    /// Websites that links may point to, comma-separated; their subdomains too. The practice pages' sites are always
    /// allowed. Any other link (an address, <c>www.…</c>, a bare domain, an email address) is refused.
    /// </summary>
    public string AllowedLinkHosts { get; set; } = "pinmeld.online";

    /// <summary>When the daily reset runs, as HH:mm in UTC.</summary>
    public string ResetAtUtc { get; set; } = "00:00";

    public int CommentsPerDay { get; set; } = 20;

    public int RepliesPerDay { get; set; } = 40;

    public int DocsPerDay { get; set; } = 5;

    /// <summary>
    /// Limits for everyone together, so a crowd (or someone with many Google accounts) can't flood the demo. When one is
    /// reached, nobody can add more of that until the reset.
    /// </summary>
    public int TotalCommentsPerDay { get; set; } = 500;

    public int TotalRepliesPerDay { get; set; } = 1000;

    public int TotalDocsPerDay { get; set; } = 100;

    /// <summary>
    /// Visitors who haven't signed in for this many days are deleted at the reset, account and all. Their comments went
    /// with the reset already; this removes their email address too.
    /// </summary>
    public int ForgetVisitorsAfterDays { get; set; } = 30;

    /// <summary>The audit log (sign-ins and changes, with who made them) keeps this many days; older entries go at the reset.</summary>
    public int KeepAuditDays { get; set; } = 30;

    /// <summary>Live edits to docs, kanbans and boards. The editor sends one about every quarter of a second while typing.</summary>
    public int DocEditsPerDay { get; set; } = 4000;

    /// <summary>
    /// How strong a word in the word list (dsojevic/profanity-list) must be to be blocked: 1 mild ("hell", "damn"),
    /// 2 medium, 3 strong, 4 severe.
    /// </summary>
    public int MinSeverity { get; set; } = 2;

    /// <summary>
    /// Words from the list to let through, comma-separated (their ids in the list). Null uses
    /// <see cref="WordFilter.DefaultAllowed"/>: words for who people are, such as "enby", rather than insults.
    /// </summary>
    public string? AllowedWords { get; set; }

    /// <summary>More words to block, comma-separated, beyond the list. They're blocked inside longer words too.</summary>
    public string ExtraBlockedWords { get; set; } = "";
}
