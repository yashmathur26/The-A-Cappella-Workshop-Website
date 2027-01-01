import { CampEmail, policyList, PolicyPage, PolicyPart } from "@/components/PolicyPage";

// Every line here describes what the website really does. Change it when that changes.
export default function Privacy() {
  return (
    <PolicyPage title="Privacy Policy" updated="January 1, 2027" intro="This page explains what The A Cappella Workshop collects when you use this website or sign up for camp, why, and who can see it.">
      <PolicyPart title="What we collect">
        <ul className={policyList}>
          <li><strong>When you sign up:</strong> the parent or guardian's name and email, and the student's name, email, grade, school and voice part, plus anything else you write on the form.</li>
          <li><strong>On the camp forms:</strong> emergency contacts, allergies, medical conditions, your signature, your answer about photos and videos, T-shirt size, and the student questionnaire.</li>
          <li><strong>When you pay:</strong> what you paid for, how much, and when. Card details go straight to Stripe, and we never see your full card number. For Zelle, we see the name, amount and note that our bank sends us.</li>
          <li><strong>When you sign in:</strong> your email, and your name if you use Google. We don't use passwords. We email you a code, or you can sign in with Google.</li>
          <li><strong>When you visit:</strong> which pages are opened, counted with a random number that's cleared when you close the tab. If something breaks, we save what went wrong, the type of browser, and your email if you're signed in.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="How we use it">
        <p>We use it to run camp: to keep track of sign-ups and payments, keep students safe, plan each week, and email you about camp, including reminders about forms and balances. You can turn reminders off in your account settings.</p>
        <p>We don't sell your information, and there are no ads on this website.</p>
      </PolicyPart>
      <PolicyPart title="Who can see it">
        <p>The people who run the workshop can see it, and they may tell camp staff what they need to know to keep students safe. These companies also handle it for us:</p>
        <ul className={policyList}>
          <li><strong>Google</strong> holds our forms, spreadsheets and email, and handles Google sign-in.</li>
          <li><strong>Stripe</strong> handles card payments.</li>
          <li><strong>Supabase</strong> stores accounts and the forms sent from them.</li>
          <li><strong>Brevo</strong> sends our emails.</li>
          <li><strong>Railway</strong> runs this website.</li>
        </ul>
        <p>We may also share information in an emergency, or if the law requires it.</p>
      </PolicyPart>
      <PolicyPart title="Students">
        <p>Accounts and forms are for parents and guardians. We ask that a parent or guardian fills them in, or sits with the student for the student questionnaire. If you think a student sent us information without a parent knowing, email us and we'll delete it.</p>
      </PolicyPart>
      <PolicyPart title="Photos and videos">
        <p>We may take photos and videos at camp. The health form asks about this. If you change your mind, or want a photo taken off our website or social media, email us.</p>
      </PolicyPart>
      <PolicyPart title="Cookies">
        <p>We use cookies to keep you signed in. Your browser also remembers your cart and a sign-up you haven't finished. Stripe and Google may use their own cookies on their pages.</p>
      </PolicyPart>
      <PolicyPart title="Seeing, fixing or deleting your information">
        <p>Email <CampEmail /> to ask for a copy of what we have, fix a mistake, or have it deleted. We may need to keep some records, such as payments, for taxes.</p>
      </PolicyPart>
      <PolicyPart title="Changes and questions">
        <p>If we change this page, we'll update the date at the top. Questions? Email <CampEmail />.</p>
      </PolicyPart>
    </PolicyPage>
  );
}
