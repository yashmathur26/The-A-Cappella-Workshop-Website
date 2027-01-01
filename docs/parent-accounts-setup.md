# Parent accounts: setup

Until steps 1 to 4 are done, the site hides the account features and checkout works as before.

## 1. Create the project and database

1. At supabase.com, create a project.
2. Open **SQL Editor**, paste in all of `supabase/migrations/20261230000000_parent_accounts.sql`, and click **Run**. Then do the same with `20261231000000_questionnaire.sql`.

## 2. Email sign-up

**Authentication > Sign In / Providers > Email**

- **Confirm email: on.** The site turns accounts off if this is off, because balances are looked up by email.
- Minimum password length: **8**. No character requirements.
- Email OTP length: **6**. Expiry: 3600 seconds or less.

The website sends its own code emails now, so these templates are only a backup. **Authentication > Emails > Templates**: use codes, not links. Open *Confirm sign up*, *Magic link* and *Reset password*. In each, replace the whole body with everything in `docs/code-email.html`, and set the subject to `Your A Cappella Workshop code: {{ .Token }}`.

**Authentication > Emails > SMTP Settings**: turn on custom SMTP. You already send from Brevo, so you don't need Resend:

- Host `smtp-relay.brevo.com`, port `587`
- Username and password from Brevo > **SMTP & API > SMTP** (this is a different key from `BREVO_API_KEY`)
- Sender `noreply@theacappellaworkshop.com`, name `The A Cappella Workshop`

**Authentication > Rate Limits**: raise the hourly email limit to suit registration day, and turn on **IP address forwarding**.

## 3. Addresses and Google

**Authentication > URL Configuration**

- Site URL: `https://www.theacappellaworkshop.com` (with `www`; the bare domain only redirects)
- Redirect URLs: `https://www.theacappellaworkshop.com/auth/callback` and, for testing, `http://127.0.0.1:5173/auth/callback`

**Google Cloud Console > APIs & Services > Credentials**

1. Set up the consent screen, then create an **OAuth client ID** of type *Web application*.
2. Authorized redirect URIs: `https://www.theacappellaworkshop.com/auth/google/callback`, `http://127.0.0.1:5173/auth/google/callback` (testing) and `https://YOUR-PROJECT.supabase.co/auth/v1/callback` (fallback)
3. Paste the client ID and secret into Supabase under **Sign In / Providers > Google**, and enable it.
4. Set the same ID and secret as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (step 4). Google then shows this site's address; without them it shows `YOUR-PROJECT.supabase.co`.
5. Publish the consent screen, or only your test users can sign in.

## 4. Railway variables

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable key (`sb_publishable_...`) |
| `SUPABASE_SECRET_KEY` | Secret key (`sb_secret_...`). Never put this in the frontend. |
| `APP_BASE_URL` | `https://www.theacappellaworkshop.com` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From Google Cloud Console (step 3) |
| `GOOGLE_FORM_HEALTH_URL` | The health form's Send link (step 5) |
| `GOOGLE_FORM_QUESTIONNAIRE_URL` | The student questionnaire's Send link. Left out, it isn't asked for. |
| `BREVO_API_KEY` | A working Brevo **API key** (not the SMTP key). Balance codes and reminders need it. |
| `FORM_REMINDERS` | Leave out. Set to `off` to stop reminder emails (step 6). |

## 5. Health Google Form

The questions, options and waiver on the dashboard are read from the Google Form itself, so edit them in Google Forms and the site follows within about 5 minutes. When a parent submits, the answers are saved here with the exact wording they saw, then sent to the Google Form. If a parent changes something later, a second response is added; use the newest.

- Make a fresh copy for each summer and set its **Send** link here, so summers don't mix.
- **Settings > Responses > Send responders a copy of their response: Off**, on this form and the three registration forms. Google adds a reCAPTCHA when it's on, so our pages can't submit. Until it's off, registration shows the embedded Google Form instead.
- Keep it open to anyone: no sign-in requirement, no "limit to 1 response", no file uploads.
- Usable question types: short answer, paragraph, multiple choice, checkboxes, dropdown and linear scale. Grids, dates, times, file uploads and jumping between sections can't be shown; Forms > Check it works names the question, and Problems lists it.
- The registration form must keep a question starting with `Student name` and one called `Parent/guardian email`. Every other question can change.
- If the questions change between a parent submitting and the answers reaching Google, they aren't sent, and Problems says so. The parent submits the form again.
- If the form doesn't ask T-shirt size, the site asks it and keeps it on the admin page only. Add a T-shirt question to the form and the site uses that one instead.

## 6. Reminder emails

Sent through Brevo in the evening (7 to 9pm Eastern) to every parent with an upcoming week who still has forms to fill in or a balance to pay, whether or not they have an account. One email per parent covers all their children.

- First one 2 days after signing up, then weekly, then every 3 days in the last 2 weeks. They stop when everything is done, the week starts, or the registration is refunded.
- Before sending, the site asks Brevo how many of today's 300 emails are left and keeps 60 back for sign-in codes. If there isn't room for everyone, the soonest camps go first and the rest wait for the next evening. On a paid plan, set `BREVO_DAILY_LIMIT`.
- Nobody is asked for money if the tracker sheet says FULL PAID. If the sheet can't be opened, nothing is sent that night and it shows under Problems.
- `guest_registrations.last_sent_at` holds when each email was last reminded. `form_reminders` is no longer used.

Parents who forget which email they used go to `/find-signup` and enter the child's and parent's names. Small typos and nicknames are fine, but both names must fit one sign-up clearly better than any other, or nothing is sent. The answer is emailed to the address on the sign-up and never shown on the page.

## 7. Directors

Create an account on the site, then run this in the SQL Editor:

```sql
update public.profiles set is_admin = true where email = 'director@example.com';
```

The dashboard then shows **Roster**, with a CSV export. It lists only families with accounts; the tracker sheet is still the full list.

## Before opening registration

With Stripe test keys, on a private copy of the site: sign up by email, log in with Google using the same email, reset the password, pay a deposit, finish the checklist, and check that the response arrives in a **copy** of the Google Form.

## Admin page

Run `supabase/migrations/20270101000000_admin.sql` in the SQL editor. It makes `theacappellaworkshop@gmail.com` an admin as soon as that account signs in, and includes the questionnaire column.

- `/admin` lists students (Stripe and the tracker sheet), accounts, forms and links, and problems. Admins are sent there instead of `/dashboard`. Add or remove other admins under Website > Admins & links.
- Weeks, prices, places, opening registration, promo codes, form links, the tracker sheet link, staff, gallery and extra FAQ questions are saved in `site_settings` and used straight away. Anything not changed there comes from the starting values in `shared/site-settings.ts` and `server/default-codes.ts`.
- Each summer has its own page: Overview, Students, Weeks & prices, and Forms, which also holds that summer's tracker sheet. Registration can't open until that summer has a registration form. Limits on how often a code can be used start again each summer.
- Newton and Wayland are hidden everywhere, but their code is still there. To bring one back, add it to `SHOWN` in `shared/site-settings.ts`. While hidden, its past sign-ups don't show in the admin page, but those parents can still see and pay their balance.
- The server works out every price at checkout. Codes are never sent to the browser as a list, and their uses are counted from paid Stripe orders.
- **Edit website** saves straight to the live site. Edits are stored in `site_content` against the original words or picture name, and pictures go in the public `site-images` bucket. If the original is rewritten in the code, its edit stops applying.
- Editing covers the public pages, not registration, payment or account pages. Put `data-no-edit` on anything that must always show the real value.
- Problems come from visitors' browsers and server errors (`server/site-problems.ts`).
