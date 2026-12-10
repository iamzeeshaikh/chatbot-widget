// Which website each site_id actually IS.
//
// The bot is told this in its system prompt so it can never name the wrong
// company or invent a domain — an 8B model asked "what site is this?" will
// happily make one up, and a visitor reading a fabricated URL in our own chat
// widget is the worst possible answer.
//
// There is no `domain` column and no DDL access (CLAUDE.md §3), so the mapping
// lives here in code. Every entry below was verified on 2026-08-20 by loading
// the live site: the packaging domains match the production Apps Script's
// SITE_DOMAINS (which resolves quote-form "Page URL:" hosts to these same
// sites), and each sports domain was confirmed by reading the `siteId=` its own
// widget tag declares.
//
// An unlisted site is not an error: siteDomain() returns null and the prompt
// simply names the company without a URL. Never guess an entry — a wrong domain
// is worse than none.
export const SITE_DOMAINS: Record<string, string> = {
  // Packaging workspace
  shopcardboardboxes: 'shopcardboardboxes.com',
  thetubepackaging: 'thetubepackaging.com',
  smallfoodboxes: 'smallfoodboxes.com',
  kraftboxpack: 'kraftboxpack.com',
  theburgerboxes: 'theburgerboxes.com',
  zeecustomboxes: 'zeecustomboxes.com',
  thecandlepackaging: 'thecandlepackaging.com',
  thepapercups: 'thepapercups.com',
  peptidesboxes: 'peptidesboxes.com',
  thecoffeesleeves: 'thecoffeesleeves.com',
  thewaxpapers: 'thewaxpapers.co',
  thecustomstickers: 'thecustomstickers.co',
  zeepack: 'zeepack.co',
  thecerealboxes: 'thecerealboxes.com',
  hotdogtrays: 'hotdogtrays.com',
  theburgersleeves: 'theburgersleeves.com',
  thecandlesleeves: 'thecandlesleeves.com',
  cardboardcups: 'cardboardcups.com',
  shopbubblemailers: 'shopbubblemailers.com',
  insertshub: 'insertshub.com',
  thediecutstickers: 'thediecutstickers.com',
  customperfumeboxes: 'customperfumeboxes.com',
  shopdisplayboxes: 'shopdisplayboxes.com',
  lipboxes: 'lipboxes.com',
  thepolymailers: 'thepolymailers.com',
  theretailpackaging: 'theretailpackaging.com',
  thefoodtrays: 'thefoodtrays.com',
  thepillowboxes: 'thepillowboxes.com',
  thecustomfolders: 'thecustomfolders.com',
  thehangtags: 'thehangtags.com',
  thecookiebags: 'thecookiebags.com',
  shopmailerboxes: 'shopmailerboxes.com',
  ordercardboardboxes: 'ordercardboardboxes.co.uk',
  thepapercupsuk: 'thepapercups.co.uk',
  paperbagsupply: 'paperbagsupply.com',
  thefoodpackaginguk: 'thefoodpackaging.co.uk',
  thecosmeticpackaginguk: 'thecosmeticpackaging.co.uk',
  shopmylarbagsuk: 'shopmylarbags.co.uk',
  shoprigidboxesuk: 'shoprigidboxes.co.uk',
  tuckboxesuk: 'tuckboxes.co.uk',
  thekraftboxesuk: 'thekraftboxes.co.uk',
  packmio: 'packmio.com',
  delipapers: 'delipapers.com',
  theparchmentpaper: 'theparchmentpaper.com',
  shopbutcherpaper: 'shopbutcherpaper.com',
  thegreaseproofpaper: 'thegreaseproofpaper.com',
  thegreaseproofpaperuk: 'thegreaseproofpaper.co.uk',
  themailerboxesuk: 'themailerboxes.co.uk',
  thegiftboxesuk: 'thegiftboxes.co.uk',
  thechocolateboxesuk: 'thechocolateboxes.co.uk',
  thecustomlabelsuk: 'thecustomlabels.co.uk',
  ordercardboardboxesus: 'ordercardboardboxes.com',
  thesoapboxesuk: 'thesoapboxes.co.uk',
  buycardboardboxesuk: 'buycardboardboxes.co.uk',
  thedisplayboxesuk: 'thedisplayboxes.co.uk',
  shopcustomboxesuk: 'shopcustomboxes.co.uk',
  thepizzaboxesuk: 'thepizzaboxes.co.uk',
  // 2026-12-01: six new US packaging sites (ZeeOps).
  themailingboxes: 'themailingboxes.com',
  thesubscriptionboxes: 'thesubscriptionboxes.com',
  shopcbdboxes: 'shopcbdboxes.com',
  californiacustomboxes: 'californiacustomboxes.com',
  texascustomboxes: 'texascustomboxes.com',
  floridacustomboxes: 'floridacustomboxes.com',
  // ZeeDesk workspace (2026-11-19)
  thelashboxes: 'thelashboxes.com',
  lashboxesuk: 'lashboxes.co.uk',
  creamboxes: 'creamboxes.com',
  thepeptidesboxes: 'thepeptidesboxes.com',
  thewhiteboxes: 'thewhiteboxes.com',
  thewhiteboxesuk: 'thewhiteboxes.co.uk',
  thepetpackaging: 'thepetpackaging.com',
  thesandwichboxes: 'thesandwichboxes.com',
  sandwichpackaginguk: 'sandwichpackaging.co.uk',
  shopcorrugatedboxes: 'shopcorrugatedboxes.com',
  thecorrugatedboxesuk: 'thecorrugatedboxes.co.uk',
  shopfoldingcartons: 'shopfoldingcartons.com',
  thefoldingboxesuk: 'thefoldingboxes.co.uk',
  thekraftenvelopes: 'thekraftenvelopes.com',
  brownenvelopesuk: 'brownenvelopes.co.uk',
  thebottleneckers: 'thebottleneckers.com',
  // 2026-11-27: tin boxes pair (ZeeDesk). Left out until 5 Dec 2026, so the
  // bot found no sending address for them and the first tin enquiry sat 7 h.
  thetinboxes: 'thetinboxes.com',
  thetinboxesuk: 'thetinboxes.co.uk',
  // 2026-12-01: CBD packaging (ZeeDesk).
  thecbdpackaging: 'thecbdpackaging.com',
  // 2026-12-10: general UK custom packaging shop (ZeeDesk).
  shopcustompackaginguk: 'shopcustompackaging.co.uk',
  // Sports workspace
  texasfootball: 'texasfootballuniforms.com',
  volleyballuniforms: 'thevolleyballuniforms.com',
  californiasoccer: 'californiasoccerjerseys.com',
  baseballjerseys: 'thebaseballjerseys.com',
  floridabasketball: 'floridabasketballjerseys.com',
  californiabaseball: 'californiabaseballjerseys.com',
  californiabasketball: 'californiabasketballjerseys.com',
  thefootballuniforms: 'thefootballuniforms.com',
  thehockeyuniforms: 'thehockeyuniforms.com',
  californiahockey: 'californiahockeyjerseys.com',
  thebasketballuniforms: 'thebasketballuniforms.com',
  therugbyuniforms: 'therugbyuniforms.com',
  // The parent brand. Without it, mail to info@zeesportswear.com was filed
  // under the mirror's fallback site (baseballjerseys), 29 Nov 2026.
  zeesportswear: 'zeesportswear.com',
}

export function siteDomain(siteId: string): string | null {
  return SITE_DOMAINS[siteId] ?? null
}

// The identity paragraph pinned to the TOP of every bot system prompt. It is
// deliberately about who the bot is and what it must not invent — the site's own
// row supplies the product knowledge underneath it.
export function siteIdentityPrompt(siteId: string, siteName: string): string {
  const domain = siteDomain(siteId)
  const name = (siteName || '').trim() || siteId
  return [
    `— WHO YOU ARE —`,
    domain
      ? `You are the live chat assistant for ${name}, the company behind the website ${domain}. The visitor is already on ${domain} right now.`
      : `You are the live chat assistant for ${name}. The visitor is already on that company's website right now.`,
    `Always call the company "${name}". Never call it anything else, never mention or recommend another company or supplier, and never state a website address, email address or phone number that is not written below. If you are asked for a contact detail that is not below, say a specialist will confirm it.`,
    ``,
  ].join('\n')
}

// The site whose own domain a send-as address is on, else `fallback`. A reply
// signs as the brand it is sent FROM: an agent who switches the From to
// info@thecustomfolders.com on a lead filed under Shop Cardboard Boxes (a
// phone-call placeholder) must not sign it "Shop Cardboard Boxes" with that
// logo (Saifullah, 2026-11-13).
export function siteIdForSender(from: string, fallback: string): string {
  const domain = (from.split('@')[1] ?? '').trim().toLowerCase()
  if (!domain) return fallback
  for (const [id, d] of Object.entries(SITE_DOMAINS)) if (d.toLowerCase() === domain) return id
  return fallback
}
