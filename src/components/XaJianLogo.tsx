export function XaJianLogo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none ${className}`}>
      <svg
        width="34"
        height="34"
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id="xajianBagGrad" x1="4" y1="4" x2="32" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF6535" />
            <stop offset="100%" stopColor="#EE4D2D" />
          </linearGradient>
        </defs>
        {/* Handle like ShopeeFood bag */}
        <path
          d="M12.5 11V9.5C12.5 6.46243 14.9624 4 18 4C21.0376 4 23.5 6.46243 23.5 9.5V11"
          stroke="#EE4D2D"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        {/* Rounded ShopeeFood orange bag body */}
        <rect x="4" y="9.5" width="28" height="23.5" rx="6.5" fill="url(#xajianBagGrad)" />
        {/* Fork on left */}
        <path
          d="M13 15V19.2C13 20.4 13.8 21.3 14.8 21.5V27.5"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M14.8 15V18.8" stroke="#FFFFFF" strokeWidth="1.75" strokeLinecap="round" />
        <path d="M16.6 15V19.2C16.6 20.4 15.8 21.3 14.8 21.5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
        {/* Spoon on right */}
        <ellipse cx="22.2" cy="18.1" rx="2.3" ry="3.1" fill="#FFFFFF" />
        <path d="M22.2 21V27.5" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
      </svg>
      <span className="text-[22px] font-extrabold tracking-tight leading-none">
        <span className="text-[#EE4D2D]">Xa</span>
        <span className="text-slate-900"> Jian</span>
      </span>
    </span>
  );
}
