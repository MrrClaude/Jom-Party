export default function Privacy() {
  return (
    <PageShell title="Privacy Policy">
      <div className="max-w-3xl mx-auto space-y-6 text-slate-300">
        <section>
          <h2 className="text-xl font-semibold text-white">What we collect</h2>
          <p>
            We collect your name, email address, avatar (if provided), room
            membership and watch history to run the service and personalize your
            experience.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">How we use it</h2>
          <p>
            We use this data to authenticate you, manage rooms, keep watch
            history, and send account emails such as verification and password
            resets.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">Sharing</h2>
          <p>
            We do not sell your personal data. We share only what is needed to
            operate the service and to comply with the law.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">Your rights</h2>
          <p>You can update or delete your account data in the profile page.</p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">Retention</h2>
          <p>
            Data is kept while your account is active and removed when you
            delete your account or rooms are cleaned up.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">Contact</h2>
          <p>Questions about privacy can be sent to our support email.</p>
        </section>
      </div>
    </PageShell>
  )
}

function PageShell({
  children,
  title,
}: {
  children: React.ReactNode
  title: string
}) {
  return (
    <div className="min-h-screen bg-[#0f0f13] py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <h1 className="text-3xl font-bold tracking-tight text-white mb-8">
          {title}
        </h1>
        {children}
      </div>
    </div>
  )
}
