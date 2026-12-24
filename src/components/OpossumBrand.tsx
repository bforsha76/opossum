import Image from "next/image";

type OpossumBrandProps = {
  subtitle?: string;
};

export default function OpossumBrand({
  subtitle = "One ecosystem. Infinite possibilities.",
}: OpossumBrandProps) {
  return (
    <div className="flex flex-col items-center text-center">
      <div className="relative aspect-[2.65/1] w-full max-w-[216px] overflow-hidden">
        <Image
          src="/images/OPSM.png"
          alt="OPSM"
          width={1056}
          height={816}
          unoptimized
          className="h-full w-full object-cover"
        />
      </div>
      <p className="mt-2 max-w-[220px] text-[10px] leading-4 tracking-[0.08em] text-[#A8C4DC]">
        Optimized Processes &amp; Smart Management
      </p>
      <div className="mt-3 flex items-center gap-2">
        <span className="h-px w-6 bg-[#477BA6]" />
        <span className="text-xs font-semibold tracking-[0.25em] text-[#69C8FF]">CORE</span>
        <span className="h-px w-6 bg-[#477BA6]" />
      </div>
      {subtitle && (
        <p className="mt-3 max-w-[220px] text-[11px] leading-5 text-[#9DB8D0]">
          {subtitle}
        </p>
      )}
    </div>
  );
}
