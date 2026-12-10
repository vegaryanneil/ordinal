// The details the legal pages (Terms, Privacy, Text Message Terms, Prize
// Division Rules) are written around. Fill in the bracketed values, have a
// lawyer review the pages, then set `draft` to false: until then every page
// shows a notice that it's a draft.
//
// Changing the Terms in a way people must agree to again? Bump TERMS_VERSION:
// accounts store the version they accepted.

export const LEGAL = {
  draft: true,
  /** The legal entity that runs Ordinal. */
  company: "[Company legal name]",
  /** Where legal notices, privacy requests and questions go. */
  email: "[legal@your-domain]",
  /** Mailing address for legal notices. */
  address: "[Mailing address]",
  /** Whose laws govern the Terms, and where disputes are heard. */
  state: "[State]",
  county: "[County]",
  /** When these versions take effect, e.g. "January 15, 2027". */
  effective: "[Effective date]",
  /** Who hosts, processes payments, sends email and texts (named in the Privacy Policy). */
  providers: {
    hosting: "Fly.io (servers in the United States)",
    payments: "Stripe",
    email: "Resend",
    texts: "Twilio",
  },
  /** Youngest age that can create an account. */
  minAge: 13,
} as const;

export const TERMS_VERSION = "2027-01";

export const LEGAL_PATHS = {
  terms: "/terms",
  privacy: "/privacy",
  texts: "/text-terms",
  prize: "/prize-rules",
} as const;
