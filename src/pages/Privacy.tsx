import { Helmet } from 'react-helmet-async';

const Privacy = () => {

    return (
        <>
            <Helmet>
                <title>Privacy Policy | Opeari</title>
                <meta
                    name="description"
                    content="Privacy Policy for Opeari (Beta). How we collect, use, and protect your data."
                />
            </Helmet>

            {/* Hero */}
            <section className="bg-[#fffaf5] px-6 py-16 md:py-20 text-center">
                <div className="max-w-4xl mx-auto">
                    <h1 className="text-3xl md:text-5xl font-bold text-[#1e6b4e] mb-6">Privacy Policy</h1>
                    <p className="text-lg text-[#4A6163] max-w-2xl mx-auto mb-6">
                        Effective Date: December 6, 2026
                    </p>
                    <p className="text-lg text-[#4A6163] max-w-2xl mx-auto leading-relaxed">
                        At Opeari, privacy matters. We believe trust starts with transparency, and we’re committed to being clear about how information is used, shared, and protected.
                    </p>
                </div>
            </section>

            {/* Content */}
            <section className="px-6 py-16 bg-white min-h-screen">
                <div className="max-w-3xl mx-auto space-y-12 text-[#4A6163] leading-relaxed">

                    {/* Information We Collect */}
                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Information We Collect</h2>
                        <p className="mb-4">We collect the information you choose to share with us. Because Opeari coordinates childcare, some of it is about your children — always provided by a parent or guardian, never collected from children directly.</p>
                        <p className="mb-2 font-semibold text-[#1e6b4e]">About you</p>
                        <ul className="list-disc pl-5 space-y-2 mb-4">
                            <li>Your name, email address, and phone number</li>
                            <li>Your ZIP code or neighborhood, and your profile information and preferences, including languages and availability</li>
                            <li>Waitlist details, if you join the waitlist before becoming a member</li>
                        </ul>
                        <p className="mb-2 font-semibold text-[#1e6b4e]">About your children, provided by you</p>
                        <ul className="list-disc pl-5 space-y-2 mb-4">
                            <li>Your child&rsquo;s name and birth month and year</li>
                            <li>Your child&rsquo;s weight, in a range (for example, 20&ndash;30 lbs)</li>
                            <li>Allergy information and the emergency care plan you write for your child</li>
                            <li>Care notes you keep for caregivers — feeding, naps, routines, and comforts</li>
                            <li>Pediatrician and medication details you choose to add</li>
                        </ul>
                        <p className="mb-2 font-semibold text-[#1e6b4e]">About your home and your care</p>
                        <ul className="list-disc pl-5 space-y-2 mb-4">
                            <li>Your home address and home details (such as stairs, pets, parking, and places you approve for outings)</li>
                            <li>Emergency contacts — names, phone numbers, and relationships</li>
                            <li>Bookings and messages, care-day updates, and the end-of-care summaries written for your sessions</li>
                            <li>Photos of your children taken by a caregiver during a care session and shared with you through Opeari</li>
                        </ul>
                        <p className="mb-2 font-semibold text-[#1e6b4e]">Referrals and endorsements</p>
                        <ul className="list-disc pl-5 space-y-2">
                            <li>When someone refers a caregiver to Opeari, we receive the referrer&rsquo;s name and contact details, the caregiver&rsquo;s name and contact details, and the written referral. We keep it private — it is not shown to anyone unless the caregiver joins Opeari and is approved.</li>
                            <li>Endorsements members write about one another</li>
                        </ul>
                    </section>

                    {/* How We Use Your Information */}
                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">How We Use Your Information</h2>
                        <p className="mb-2">We use your information to:</p>
                        <ul className="list-disc pl-5 space-y-2">
                            <li>Create and manage your account</li>
                            <li>Enable connections and communication on the platform</li>
                            <li>Coordinate care — including sharing the right care details with the caregiver booked for a session, at the right stage</li>
                            <li>Operate referrals and endorsements</li>
                            <li>Keep the community safe and respond to support requests</li>
                            <li>Improve and maintain the Opeari experience</li>
                        </ul>
                    </section>

                    {/* Cookies & Analytics */}
                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Cookies & Analytics</h2>
                        <p className="mb-4">
                            We use Google Analytics (GA4) to understand how Opeari is used — which pages people visit, how long they stay, and what kind of device they are on — so we can improve the platform. Google Analytics sets a cookie that gives your browser a random identifier, and it receives information such as the pages you view, your approximate location (from your IP address; Google does not store the full address), and your device and browser type.
                        </p>
                        <p>
                            This data is not anonymous in the strict sense: the random identifier can link your visits together. We do not send Google your name, your email address, your children&rsquo;s details, or the contents of your care sessions, and we do not use analytics data to advertise to you. You can block analytics cookies in your browser settings, and Opeari will still work.
                        </p>
                    </section>

                    {/* Third-Party Services */}
                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Third-Party Services</h2>
                        <p>
                            We use trusted third-party services (such as authentication, database, and email providers) to operate Opeari. These providers only process the data necessary to deliver their services and are required to protect your information.
                        </p>
                    </section>

                    {/* Data Sharing */}
                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Data Sharing</h2>
                        <p className="mb-4">
                            We do not sell your personal data.
                        </p>
                        <p className="mb-2">Your information is shared only:</p>
                        <ul className="list-disc pl-5 space-y-2">
                            <li>With people you choose to connect with</li>
                            <li>With the caregiver booked for a care session — your children&rsquo;s care details and your home address are shared in stages, and contact details are never displayed on profiles</li>
                            <li>With service providers required to operate Opeari</li>
                        </ul>
                        <p className="mt-4">
                            If you share an end-of-care summary link, anyone with that link can see the summary until it expires or you stop sharing it.
                        </p>
                    </section>

                    {/* Data Retention */}
                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Data Retention</h2>
                        <p className="mb-4">
                            We keep your own information while your account is active. Your children&rsquo;s records are different — they do not stay for as long as your account does, and they are deleted on the schedule below even if your account is still active.
                        </p>
                        <p className="mb-4">
                            We delete your children&rsquo;s records — their profiles, care details, allergy and care-plan notes, and the records of their care sessions, including any photos shared during a session — 12 months after your family&rsquo;s last care session with us. Photos shared during a care session are deleted with that session&rsquo;s record; we do not keep a separate copy.
                        </p>
                        <p>
                            You may request deletion of your data at any time, and deleting your account deletes your children&rsquo;s records sooner. If you delete your account, there is a 30-day grace period in case the deletion was a mistake; after that, your information — including your children&rsquo;s records and care photos — is deleted, except for the limited records we must keep for safety or legal reasons. When a record is kept for one of those reasons, we keep only what the reason requires.
                        </p>
                    </section>

                    {/* Data Security */}
                    <section>
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Data Security</h2>
                        <p>
                            We take reasonable steps to protect your information. While no system can guarantee complete security, we are committed to safeguarding your data and continuously improving our protections.
                        </p>
                    </section>

                    {/* Contact */}
                    <section className="pt-8 border-t border-[#1e6b4e]/10">
                        <h2 className="text-2xl font-bold text-[#1e6b4e] mb-4">Contact</h2>
                        <p>
                            Questions? <a href="mailto:support@opeari.com" aria-label="Email Opeari" className="text-[#1e6b4e] font-bold underline hover:opacity-80">Get in touch</a>
                        </p>
                    </section>

                </div>
            </section>
        </>
    );
};

export default Privacy;
