type OpossumBrandProps = {
  subtitle?: string;
};

export default function OpossumBrand({
  subtitle = "Central Business Workspace",
}: OpossumBrandProps) {
  return (
    <div className="flex flex-col">
      <span className="text-lg font-bold tracking-[0.2em]">
        OPOSSUM
      </span>

      <span className="text-xs font-medium tracking-[0.25em] opacity-70">
        CORE
      </span>

      <span className="mt-1 text-xs opacity-60">
        {subtitle}
      </span>
    </div>
  );
}