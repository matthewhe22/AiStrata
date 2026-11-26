import { createContext, useContext } from 'react';

export const OcCtx = createContext(null);
export const useOc = () => useContext(OcCtx);
export const go = (r) => { window.location.hash = `#/${r}`; };
