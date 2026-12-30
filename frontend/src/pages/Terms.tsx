export default function Terms() {
  return (
    <PageShell title="Terms of Service">
      <div className="max-w-3xl mx-auto prose prose-invert prose-slate text-slate-300 space-y-6">
        <section>
          <h2 className="text-xl font-semibold text-white">
            1. Acceptance of terms
          </h2>
          <p>By using MovieTogether you agree to these terms of service.</p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">
            2. Content you may share
          </h2>
          <p>
            You may only share videos you have the right to access and
            distribute. Do not upload or share content you do not own or have
            permission to use.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">
            3. Account responsibility
          </h2>
          <p>
            You are responsible for keeping your credentials secure and for your
            activity under your account.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">
            4. Prohibited conduct
          </h2>
          <p>
            Harassment, abuse, or interference with other members is prohibited.
            We may remove content or accounts that violate these terms.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">5. Availability</h2>
          <p>
            MovieTogether is provided as is. We aim to keep it running but do
            not guarantee uninterrupted service.
          </p>
        </section>
        <section>
          <h2 className="text-xl font-semibold text-white">6. Changes</h2>
          <p>
            We may update these terms at any time. Continued use after changes
            means acceptance of the updated terms.
          </p>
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
