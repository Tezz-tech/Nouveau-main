import { AppError } from '../lib/errors.js';
import { getSettings } from './settings.js';

/**
 * The country allowlist. Empty means everyone is welcome. Checked at sign-up and every sign-in
 * for customers; staff are exempt so an admin can never lock themselves out.
 */
export async function assertCountryAllowed(country) {
  const { allowedCountries } = await getSettings();
  if (allowedCountries.length && !allowedCountries.includes(String(country).toUpperCase()))
    throw new AppError(
      403,
      'country_blocked',
      'Nouveau is not available in your country yet. We are sorry, and we will announce when that changes.',
    );
}

export async function registrationCountry(country) {
  if (country) {
    await assertCountryAllowed(country);
    return country.toUpperCase();
  }
  const { allowedCountries } = await getSettings();
  const fallback = allowedCountries.includes('NG') ? 'NG' : (allowedCountries[0] ?? 'NG');
  await assertCountryAllowed(fallback);
  return fallback;
}
