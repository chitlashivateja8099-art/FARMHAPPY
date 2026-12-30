import { useEffect, useState } from "react";
import { Sprout } from "lucide-react";

interface ProduceImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export function ProduceImage({ src, alt, className = "", fallbackLabel }: ProduceImageProps) {
  const [failed, setFailed] = useState(false);

  // Reset error state whenever the image URL changes (e.g., after async upload or edit)
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#EFECE3] text-[#52635B] ${className}`}
        role="img"
        aria-label={alt}
      >
        <Sprout className="w-8 h-8 text-[#0E6B47]/60 mb-2" strokeWidth={1.5} />
        <span className="text-xs font-medium px-4 text-center truncate max-w-full">
          {fallbackLabel || alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
