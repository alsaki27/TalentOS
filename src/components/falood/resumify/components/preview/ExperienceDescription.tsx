import type { Experience } from '@/components/falood/resumify/types/resume';

export function ExperienceDescription({ experience }: { experience: Experience }) {
  if (experience.descriptionStyle === 'bold') return <strong>{experience.description}</strong>;
  if (experience.descriptionStyle === 'italic') return <em>{experience.description}</em>;
  return experience.description;
}
