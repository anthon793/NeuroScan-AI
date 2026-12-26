import { Link } from 'react-router-dom';
import { LuBrain, LuFileText, LuScan, LuUpload } from 'react-icons/lu';

const workflow = [
  {
    icon: LuUpload,
    title: 'Upload a scan',
    description: 'Choose a brain MRI in DICOM, JPEG, or PNG format.',
  },
  {
    icon: LuScan,
    title: 'Review the findings',
    description: 'Compare the original scan with areas the model flags for review.',
  },
  {
    icon: LuFileText,
    title: 'Export a report',
    description: 'Download a PDF summary or export scan records as a CSV.',
  },
];

const pageWidth = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8 lg:px-12';
const textLink = 'underline decoration-current/30 underline-offset-4 hover:decoration-current';
const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4';

export default function Home() {
  return (
    <div className="min-h-screen bg-white text-[#172c46]">
      <header className="border-b border-[#dce6ef] bg-white">
        <div className={`${pageWidth} flex min-h-[4.5rem] items-center justify-between gap-x-5`}>
          <Link to="/" aria-label="NeuroScan AI home" className={`${focus} inline-flex items-center gap-2.5 rounded-sm font-semibold`}>
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#193555] text-[#d1e6fa]">
              <LuBrain aria-hidden="true" className="h-5 w-5" />
            </span>
            <span className="tracking-tight">NeuroScan AI</span>
          </Link>
          <nav aria-label="Main navigation" className="flex items-center gap-8 text-sm font-medium">
            <a href="#how-it-works" className={`${focus} hidden rounded-sm hover:text-primary-500 sm:inline`}>
              How it works
            </a>
            <a href="#about" className={`${focus} hidden rounded-sm hover:text-primary-500 sm:inline`}>
              About
            </a>
            <Link to="/login" className={`${focus} inline-flex min-h-11 items-center rounded-md border border-[#aebfce] px-4 hover:border-primary-500 hover:bg-[#eaf1f6]`}>
              Sign in
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section
          aria-labelledby="home-title"
          className="border-b border-[#dce6ef] lg:bg-[linear-gradient(90deg,#fff_57%,#e6eff9_57%)]"
        >
          <div className={`${pageWidth} grid items-center gap-10 py-12 sm:py-16 lg:grid-cols-[1fr_0.96fr] lg:gap-12 xl:gap-16`}>
            <div className="min-w-0">
              <h1 id="home-title" className="text-[clamp(2.6rem,5.4vw,4.75rem)] font-normal leading-[1.02] tracking-[-0.055em] [font-family:Georgia,serif]">
                A workspace for <span className="block pr-2 italic text-primary-500">brain MRI review</span>
              </h1>
              <p className="mt-6 max-w-[27rem] border-l-2 border-[#83add1] pl-4 text-lg leading-relaxed text-[#40566c]">
                Upload a scan, see where the model flags a possible tumor, and save your findings in a report.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
                <Link
                  to="/login"
                  className={`${focus} inline-flex min-h-12 items-center rounded-md bg-primary-500 px-5 font-semibold text-white shadow-sm hover:bg-primary-700 focus-visible:outline-primary-500`}
                >
                  Sign in to NeuroScan
                </Link>
                <a href="#how-it-works" className={`${focus} ${textLink} inline-flex min-h-11 items-center rounded-sm font-medium text-primary-500`}>
                  See how it works
                </a>
              </div>
            </div>

            <figure className="min-w-0 rounded-[1.25rem] border border-[#aac4dd] bg-[#d3e4f5] p-3 shadow-[0_18px_36px_-21px_#264a75] sm:p-4">
              <div className="overflow-hidden rounded-xl border border-[#233b56] bg-black">
                <div className="flex justify-center px-2">
                  <img
                    src={`${import.meta.env.BASE_URL}brain-mri-axial.png`}
                    width={724}
                    height={851}
                    alt="Axial T2-weighted MRI slice of a brain showing both hemispheres"
                    className="h-[clamp(15rem,31vw,23rem)] w-auto max-w-full object-contain"
                    fetchPriority="high"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[#384d68] bg-[#11243d] px-4 py-3.5 text-sm sm:px-5">
                  <span className="font-semibold text-[#f2f6fa]">Sample brain MRI</span>
                  <span className="text-[#c6d9ec]">Axial &middot; T2-weighted</span>
                </div>
              </div>
              <figcaption className="px-1 pt-3 text-sm leading-relaxed text-[#2b4764]">
                MRI by <a href="https://commons.wikimedia.org/wiki/File:Brain-T2-axial.png" className={`${focus} ${textLink} rounded-sm`}>Sean Novak</a>
                {' '}&middot;{' '}
                <a href="https://creativecommons.org/licenses/by-sa/4.0/" className={`${focus} ${textLink} rounded-sm`}>CC BY-SA 4.0</a>
              </figcaption>
            </figure>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="workflow-title">
          <div className={`${pageWidth} pt-11 sm:pt-14`}>
            <h2 id="workflow-title" className="text-4xl tracking-tight [font-family:Georgia,serif] sm:text-5xl">
              How it works
            </h2>
            <ol className="mt-7 grid divide-y divide-[#d1dfed] rounded-xl border border-[#d1dfed] bg-[#f2f7fc] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              {workflow.map(({ icon: Icon, title, description }) => (
                <li key={title} className="flex items-start gap-4 p-5 sm:block lg:flex lg:p-6">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#d7e6f3] text-[#214e79] sm:mb-4 lg:mb-0">
                    <Icon aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-lg font-semibold">{title}</h3>
                    <p className="mt-1.5 max-w-xs leading-relaxed text-[#40566c]">{description}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="about" aria-labelledby="about-title" className={`${pageWidth} py-11 sm:py-14`}>
          <div className="grid gap-x-10 gap-y-2 border-l-4 border-[#8aa9c4] pl-5 sm:grid-cols-[1fr_2fr] sm:items-baseline sm:pl-7">
            <h2 id="about-title" className="text-3xl tracking-tight [font-family:Georgia,serif]">
              About NeuroScan AI
            </h2>
            <p className="max-w-2xl leading-relaxed text-[#40566c]">
              NeuroScan AI is a research and assistive tool. A licensed radiologist should confirm
              any findings before they inform a clinical decision.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#d5dfe6] bg-[#f3f7fb]">
        <div className={`${pageWidth} flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5 text-sm text-[#465d6d]`}>
          <p>&copy; {new Date().getFullYear()} NeuroScan AI</p>
          <Link to="/login" className={`${focus} ${textLink} inline-flex min-h-11 items-center rounded-sm font-medium text-primary-500`}>
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}
