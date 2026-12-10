const AD_HOSTS = [
  "doubleclick.net", "googlesyndication.com", "googleadservices.com", "adservice.google.com", "pagead2.googlesyndication.com",
  "google-analytics.com", "googletagmanager.com", "googletagservices.com", "imasdk.googleapis.com",
  "amazon-adsystem.com", "adnxs.com", "adsrvr.org", "criteo.com", "criteo.net", "taboola.com", "outbrain.com",
  "scorecardresearch.com", "quantserve.com", "quantcount.com", "moatads.com", "pubmatic.com", "rubiconproject.com",
  "openx.net", "casalemedia.com", "indexww.com", "sharethrough.com", "smartadserver.com", "teads.tv", "yieldmo.com",
  "33across.com", "adform.net", "adroll.com", "advertising.com", "bidswitch.net", "bluekai.com", "contextweb.com",
  "demdex.net", "everesttech.net", "exelator.com", "eyeota.net", "lijit.com", "mathtag.com", "media.net", "mookie1.com",
  "rfihub.com", "rlcdn.com", "serving-sys.com", "simpli.fi", "spotxchange.com", "stickyadstv.com", "tapad.com",
  "tremorhub.com", "turn.com", "undertone.com", "zedo.com", "zemanta.com", "adcolony.com", "applovin.com",
  "unityads.unity3d.com", "chartboost.com", "inmobi.com", "mopub.com", "vungle.com", "facebook.net", "connect.facebook.net",
  "ads-twitter.com", "ads.linkedin.com", "analytics.tiktok.com", "ads.yahoo.com", "adtech.de", "hotjar.com",
  "mouseflow.com", "fullstory.com", "crazyegg.com", "clarity.ms", "newrelic.com", "nr-data.net", "segment.io",
  "segment.com", "mixpanel.com", "amplitude.com", "branch.io", "adjust.com", "appsflyer.com", "kochava.com",
  "optimizely.com", "chartbeat.com", "chartbeat.net", "parsely.com", "krxd.net", "agkn.com", "adsafeprotected.com",
  "doubleverify.com", "innovid.com", "flashtalking.com", "gumgum.com", "kargo.com", "nativo.com", "revcontent.com",
  "mgid.com", "propellerads.com", "popads.net", "popcash.net", "adsterra.com", "exoclick.com", "trafficjunky.net",
  "juicyads.com", "hilltopads.net",
];

const hosts = new Set(AD_HOSTS);

export function isAdHost(hostname: string) {
  let h = hostname.toLowerCase();
  while (true) {
    if (hosts.has(h)) return true;
    const dot = h.indexOf(".");
    if (dot < 0) return false;
    h = h.slice(dot + 1);
  }
}

export const AD_HOST_COUNT = AD_HOSTS.length;

export function domainAllowed(hostname: string, allowed: string[]) {
  const h = hostname.toLowerCase();
  return allowed.some((d) => {
    const domain = d.toLowerCase().replace(/^\*?\./, "");
    return h === domain || h.endsWith("." + domain);
  });
}
