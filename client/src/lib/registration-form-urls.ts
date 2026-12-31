import { REGISTRATION_FORMS, type FormLocation } from "@shared/google-form";
import { campYear, settings } from "@shared/site-settings";

/** Address for showing a location's Google Form inside our page, if our own form can't be used. */
export function formEmbedUrl(location: FormLocation): string {
  const url = settings.forms ? settings.forms[campYear()]?.[location] ?? "" : campYear() === 2026 ? REGISTRATION_FORMS[location] : "";
  return /docs\.google\.com/.test(url) && !/[?&]embedded=/.test(url) ? `${url}${url.includes("?") ? "&" : "?"}embedded=true` : url;
}
