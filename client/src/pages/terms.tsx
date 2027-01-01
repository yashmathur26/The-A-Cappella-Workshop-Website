import { Link } from "wouter";
import { CampEmail, policyList, PolicyPage, PolicyPart } from "@/components/PolicyPage";
import { DEPOSIT_DOLLARS } from "@shared/promo";

// The payment rules match the FAQ. Change both together.
export default function Terms() {
  return (
    <PolicyPage title="Terms" updated="January 1, 2027" intro="These are the rules for using this website and signing up for The A Cappella Workshop. By making an account or signing up, you agree to them.">
      <PolicyPart title="Signing up">
        <ul className={policyList}>
          <li>You must be the student's parent or guardian, or have their permission, to sign them up.</li>
          <li>Please give us correct information, especially about health and emergency contacts, and tell us if it changes.</li>
          <li>A spot is saved once we get your deposit or full payment.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="Payments">
        <ul className={policyList}>
          <li>You can pay in full, or pay a ${DEPOSIT_DOLLARS} deposit and the rest before camp starts.</li>
          <li>Card payments have a 3.6% processing fee, shown before you pay. Zelle has no fee.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="Refunds and canceling">
        <ul className={policyList}>
          <li>The ${DEPOSIT_DOLLARS} deposit is non-refundable.</li>
          <li>Once a session starts, tuition is non-refundable.</li>
          <li>To cancel, email <CampEmail />. Deleting your account doesn't cancel a camp week.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="Your account">
        <p>We sign you in with a code sent to your email, or with Google. Keep your email account safe, and don't share your codes. We'll never ask you for one. If you think someone else got into your account, email us.</p>
      </PolicyPart>
      <PolicyPart title="This website">
        <p>Please don't try to break the website or get into anyone else's information. We work to keep everything here correct, but dates, prices and details can change, and we'll email families if a change affects them.</p>
      </PolicyPart>
      <PolicyPart title="Privacy and questions">
        <p>Our <Link href="/privacy" className="link-drawn font-bold text-brand">Privacy Policy</Link> explains how we handle your information. Questions about these terms? Email <CampEmail />.</p>
      </PolicyPart>
    </PolicyPage>
  );
}
