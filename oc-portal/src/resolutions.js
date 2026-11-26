// Which resolutions can authorise an action — mirrors requireResolution() in oc-core,
// so the UI only offers choices the engine will accept.
import { inForce, satisfiesType } from '../../oc-core/src/index.js';

export function usableResolutions(oc, today, { purposes, type = 'ordinary', generalMeeting = false, unused = true } = {}) {
  return oc.motions.filter((m) => inForce(m, today)
    && (!purposes || purposes.includes(m.category))
    && satisfiesType(oc, m, type)
    && (!generalMeeting || m.via === 'meeting')
    && (!unused || !(m.usedFor || []).length));
}

export const resolutionOptions = (list, empty = '— select a resolution —') => [['', empty], ...list.map((m) => [m.id, `${m.title} (${m.type}, ${m.decidedAt || ''})`])];
