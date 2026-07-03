import { useEffect, useState } from 'react';

export const SettingToggle = ({ label, value, onChange }) => (
  <div className="flex flex-col gap-2">
    <label className="text-[#ba3f42] font-bold flex items-center gap-1"><span className="text-sm">✱</span> {label}</label>
    <div className="flex bg-[#e8decb] rounded-full p-1 w-max shadow-inner">
      <button onClick={() => onChange(true)} className={`px-6 py-1.5 rounded-full text-sm font-bold transition-all ${value ? 'bg-[#ba3f42] text-white shadow-md' : 'text-[#7a6b5d] hover:bg-white/50'}`}>ON</button>
      <button onClick={() => onChange(false)} className={`px-6 py-1.5 rounded-full text-sm font-bold transition-all ${!value ? 'bg-[#ba3f42] text-white shadow-md' : 'text-[#7a6b5d] hover:bg-white/50'}`}>OFF</button>
    </div>
  </div>
);

export const SettingSlider = ({ label, value, min, max, step, suffix = '', onChange }) => (
  <div className="flex flex-col gap-2 w-full">
    <div className="flex justify-between text-[#ba3f42] font-bold">
      <label className="flex items-center gap-1"><span className="text-sm">✱</span> {label}</label>
      <span className="text-[#4a4036] bg-[#e8decb] px-2 py-0.5 rounded text-sm">{value}{suffix}</span>
    </div>
    <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(parseFloat(event.target.value))} className="w-full h-2 bg-[#d9c5b2] rounded-lg appearance-none cursor-pointer accent-[#ba3f42]" />
  </div>
);

export const SettingSectionTitle = ({ title, extra }) => (
  <div className="flex flex-wrap items-center gap-4 mb-6">
    <h3 className="text-lg font-black text-[#ba3f42] tracking-widest whitespace-nowrap">{title}</h3>
    <div className="hidden sm:block flex-1 border-b-2 border-dashed border-[#e6d5b8] min-w-[20px]"></div>
    {extra && <div className="shrink-0 flex items-center gap-2">{extra}</div>}
  </div>
);

export const TypewriterPreview = ({ speed, text, textStyle }) => {
  const [displayed, setDisplayed] = useState('');

  useEffect(() => {
    setDisplayed('');
    let index = 0;
    const timer = setInterval(() => {
      setDisplayed(text.slice(0, index + 1));
      index += 1;
      if (index >= text.length) clearInterval(timer);
    }, speed);

    return () => clearInterval(timer);
  }, [speed, text]);

  return (
    <div style={textStyle} className="whitespace-pre-wrap flex-1 break-words">
      {displayed}<span className="inline-block w-2.5 h-5 ml-1 bg-white/70 animate-pulse align-middle rounded-sm"></span>
    </div>
  );
};
