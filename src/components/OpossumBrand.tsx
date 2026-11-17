import Image from "next/image";
type OpossumBrandProps = {
  subtitle?: string;
};

export default function OpossumBrand({
  subtitle = "One ecosystem. Infinite possibilities.",
}: OpossumBrandProps) {
  return (
    <div className="flex flex-col items-center text-center">

      {/* LOGO */}
      <div
        className="
          mb-4 flex h-20 w-20
          items-center justify-center
          rounded-2xl
          border border-[#4C86B5]
          bg-gradient-to-br
          from-[#193B65]
          to-[#0B2039]
          shadow-[0_0_32px_rgba(56,189,248,0.45)]
        "
      >
<Image
  src="/images/opossum-logo.png?v=2"
  alt="OPOSSUM Logo"
  width={80}
  height={80}
  unoptimized
  className="h-full w-full object-contain"
/>  </div>

      {/* PRODUCT NAME */}
      <h1 className="text-2xl font-bold tracking-[0.25em] text-white">
        OPOSSUM
      </h1>

      {/* ACRONYM */}
      <p className="mt-2 max-w-[220px] text-[10px] leading-4 tracking-[0.08em] text-[#A8C4DC]">
        Optimized Processes &amp; Smart Management
      </p>

      {/* PLATFORM */}
      <div className="mt-4 flex items-center gap-2">
        <span className="h-px w-6 bg-[#477BA6]" />

        <span className="text-xs font-semibold tracking-[0.25em] text-[#69C8FF]">
          CORE
        </span>

        <span className="h-px w-6 bg-[#477BA6]" />
      </div>

      {/* TAGLINE */}
      <p className="mt-3 max-w-[220px] text-[11px] leading-5 text-[#9DB8D0]">
        {subtitle}
      </p>

    </div>
  );
}