import { Plus, Trash2 } from 'lucide-react';
import { useResume } from '@/components/falood/resumify/contexts/ResumeContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { ResumeCertification } from '@/lib/falood/resumeSectionOptions';
import { ResumeDateFields } from './ResumeDateFields';

export function CertificationsForm() {
  const { state, updateCertificationEntries } = useResume();
  const certifications = state.resumeData.certificationEntries ?? [];
  const update = (id: string, fields: Partial<ResumeCertification>) => {
    updateCertificationEntries(certifications.map((entry) => entry.id === id ? { ...entry, ...fields } : entry));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-3">
          Certifications
          <Button type="button" size="sm" onClick={() => updateCertificationEntries([
            ...certifications, { id: crypto.randomUUID(), title: '', description: '' },
          ])}>
            <Plus className="mr-2 h-4 w-4" /> Add certification
          </Button>
        </CardTitle>
      </CardHeader>
      {certifications.length > 0 && (
        <CardContent className="space-y-4">
          {certifications.map((entry, index) => (
            <fieldset key={entry.id} className="space-y-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">Certification {index + 1}</legend>
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1 space-y-2">
                  <Label htmlFor={`cert-title-${entry.id}`}>Certificate title *</Label>
                  <Input id={`cert-title-${entry.id}`} value={entry.title} aria-required="true"
                    onChange={(event) => update(entry.id, { title: event.target.value })} />
                </div>
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove certification ${index + 1}`}
                  onClick={() => updateCertificationEntries(certifications.filter((item) => item.id !== entry.id))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-2">
                  <Label htmlFor={`cert-style-${entry.id}`}>Description style</Label>
                  <select id={`cert-style-${entry.id}`} className="w-full rounded-md border bg-background p-2 text-sm"
                    value={entry.descriptionType ?? 'paragraph'} onChange={(event) => update(entry.id, {
                      descriptionType: event.target.value === 'bullets' ? 'bullets' : 'paragraph',
                    })}>
                    <option value="paragraph">Paragraph</option>
                    <option value="bullets">Bullet points</option>
                  </select>
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor={`cert-column-${entry.id}`}>Column (two-column templates)</Label>
                  <select id={`cert-column-${entry.id}`} className="w-full rounded-md border bg-background p-2 text-sm"
                    value={entry.placement ?? 'right'} onChange={(event) => update(entry.id, {
                      placement: event.target.value === 'left' ? 'left' : 'right',
                    })}>
                    <option value="left">Left column</option>
                    <option value="right">Right column</option>
                  </select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`cert-description-${entry.id}`}>Description (optional)</Label>
                <Textarea id={`cert-description-${entry.id}`} value={entry.description} rows={3}
                  placeholder={entry.descriptionType === 'bullets' ? 'Enter one bullet point per line' : undefined}
                  onChange={(event) => update(entry.id, { description: event.target.value })} />
              </div>
              <ResumeDateFields dates={entry} onChange={(fields) => update(entry.id, fields)} />
            </fieldset>
          ))}
        </CardContent>
      )}
    </Card>
  );
}
