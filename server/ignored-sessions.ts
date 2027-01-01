/**
 * Old test purchases made with the live Stripe key (Aug 2025 to Feb 2026, $0 to $1).
 * Stripe can't delete them, so they are skipped here. Otherwise every sync
 * would bring their made-up students back.
 */
export const IGNORED_SESSIONS = new Set([
  "cs_live_b1EE8prhexOcVnJmkXBisenBKwYSOpj9ygplAK7nQupWx98VOPWSgIMr7d",
  "cs_live_a1f1IYx2Q5BwBokj3NYuT4C3Y784yEXW5AZvMZwNNtBRHSogLaslSrT4aB",
  "cs_live_a1031JONwo2Uf4wZYeKzSZBtpOH5yysYpwY0naBrOZgq09AAtW2Ev1bBBy",
  "cs_live_a1yMzuAVkbeJa3OqiLMbCWpXFBg88DOLcUi1ZTDk71MxuDxmdKt8bL6Eel",
  "cs_live_a1IiJvvXIVDJ8zfU6DOdCAE1TCTC2mdtKWA5Oe8tYsipQVKBlZQAknoasW",
  "cs_live_a1yiA3T6vSH4MizMjlBZsGsANTIOp7g8F63z1Md0aw6UEaVy9EveVm9T54",
  "cs_live_a1UKHTNc6KJ9dIYYrvKwbiFDQr6dGgzouQQCZY7ybqhykAwa1PbpU5fcyG",
  "cs_live_a1WFEbT8KTOjDoYtQK8bhG6CaV29HZEu1Scbgi10tQBKjBFvF6r3hkfNBh",
  "cs_live_a1Qevi3qZGtTJWHySCnLOuIE8ZfNw9iyIJWIx7mvITJHb3BlNdZbFt6sZm",
  "cs_live_a1SOX3rcGqNmxZCuKuAGQKGOjr60UrZvTePHXeOdobzWWw8AHbXtB6iS6B",
  "cs_live_a1knk5Ub9s1N5PHhvit78MOWYErP1u2b9QpGLIlQo0ea1VzOo0XpWyO3Vi",
  "cs_live_a1uSQYwnEzJCl0w0vb9knvx5DmthNpSxTAUiCNLdzpYg22hAqRj26GLw6t",
  "cs_live_b1YDQgkYkCiBW1pu94QmIOFCY6E7413BHlpwdRQmCkvE947TaTS8VjUzKI",
  "cs_live_a19pUJ9dCVLzEHhOpuAtrTxY86yvMHvGrJYaIKSsZwI3A05GOxzz7zKKoP",
  // Free test sign-ups on the live site, December 31, 2026.
  "cs_live_agW8zA84rTF1M470hxQjqeqdgYS8NxxDTUbSXme3j9AeADks8cANV9r5Ec",
  "cs_live_agbLHNNj1OT2TavD7vn9fmw2TF8NzvySDDVUXRwQEeG9wg1UzfoEPVh1zK",
  // More of them, through January 1, 2027.
  "cs_live_agjX52hC5zluzBn8s0bcx49vnCKmVgxfhWadUEktzfqD5nD67arsJvemkY",
  "cs_live_agerige56IStYZydSl6v3xKf76dGT2CsXUC7EquZHZidGaYMT6mg7tJ7hN",
  "cs_live_agKMMuRw9dBxaTQf06LtfxetS7iTldWfQ2E0RgEcOmYYmpdCWBLV7RLpe4",
  "cs_live_agQLgpzFNHRKPPuywz2UEVs6BuONQFHI9EPELnejLnpe8VWHV1UTP697tD",
  "cs_live_ag9TiFObiTSO1ekJ8O86wHJ48dSpsndjuRb4y2YsL8Mp0XvEd9P6wIAknI",
  "cs_live_agjyI6HHr07fwh3zI98gXIyXKiaEd94NAU81DPwcCvDJcmQh3DCJRORaZz",
  "cs_live_agEQR9jRw77WXTihV4cK0FyAG6cgk99IFamuXVsv4vJk42OTAboHC5hMfO",
  "cs_live_agAgZNOkCZOUngIcP5Or1ZBHdGa0YYxXmR0tiR3YELs5yA12mHrcrHmw9a",
  "cs_live_agt0t6pCMpfulXzfLkStu2wpgE6C07dy8oYjEn5OBJkqq9EggJdxiU7oWZ",
  "cs_live_agrxUM6CCjyTldx1aweKcelTVG5ZZFFx2CT7Xuau5Dj6mFSRiaINujhX3z",
]);
