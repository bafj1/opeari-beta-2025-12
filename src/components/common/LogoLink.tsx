import { Link } from 'react-router-dom'

// The brand lockup from the shared Header (original /icon.svg asset +
// "Opeari" wordmark, same markup and classes), as a standalone link
// home. The standalone public/auth pages — /login, /forgot-password,
// /update-password, /caregiver-interest, /refer-a-caretaker — do not
// render the shared Header (it suppresses itself on /login, and the
// others never had it), and on phone widths several of them showed no
// logo and no way back to the homepage at all. This restores that
// logo link, unchanged, on those pages.
export default function LogoLink({ className = '' }: { className?: string }) {
  return (
    <Link
      to="/"
      className={`flex items-center gap-2 transition-opacity hover:opacity-80 focus:outline-none decoration-transparent ${className}`}
    >
      <img src="/icon.svg" alt="" className="h-7 w-7 sm:h-8 sm:w-8" />
      <span className="text-[#1E6B4E] font-bold text-lg sm:text-2xl">Opeari</span>
    </Link>
  )
}
