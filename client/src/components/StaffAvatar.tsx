import { cn } from "@/lib/utils";
import { getInitials } from "@/lib/staff-roster";

interface StaffAvatarProps {
  name: string;
  photo?: string;
  /** Used for alt text and the size of the initials fallback. */
  variant: "teacher" | "ta";
}

/** Square headshot that fills its column. Falls back to initials. */
export function StaffAvatar({ name, photo, variant }: StaffAvatarProps) {
  if (photo) {
    return (
      <div className="photo aspect-square">
        <img
          src={photo}
          alt={`${name}, ${variant === "teacher" ? "teacher" : "teaching assistant"}`}
          loading="lazy"
          decoding="async"
        />
      </div>
    );
  }

  return (
    <div
      aria-label={`${name} — photo coming soon`}
      className={cn(
        "photo flex aspect-square select-none items-center justify-center font-black text-brand",
        variant === "teacher" ? "text-4xl" : "text-2xl",
      )}
    >
      {getInitials(name)}
    </div>
  );
}
