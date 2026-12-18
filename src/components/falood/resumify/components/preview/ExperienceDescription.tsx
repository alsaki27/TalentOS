import type { Experience } from '@/components/falood/resumify/types/resume';

export function ExperienceDescription({ experience }: { experience: Experience }) {
  if (!experience.description) return null;

  const Text = experience.descriptionStyle === 'bold' ? 'strong'
    : experience.descriptionStyle === 'italic' ? 'em' : 'span';
  return <Text style={{ whiteSpace: 'pre-line' }}>{experience.description}</Text>;
}
