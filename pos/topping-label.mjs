export function formatTopping(name, portions=1){
  return name+': '+portions+' phần/ly';
}
// Earlier drafts and prep rows used a bare name for one portion and " ×N" for multiple.
export function formatLegacyTopping(text){
  if(typeof text!=='string')return '';
  if(/: (?:[1-9]|1[0-2]) phần\/ly$/.test(text))return text;
  const saved=/^(.*) ×([2-9]|1[0-2])$/.exec(text);
  return saved?formatTopping(saved[1],Number(saved[2])):formatTopping(text);
}
