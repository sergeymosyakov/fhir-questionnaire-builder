// Seasonal greeting above the empty preview: shown from 15 December to 10 January, by the visitor's clock.
export const isHolidaySeason = (date) => (date.getMonth() === 11 && date.getDate() >= 15) || (date.getMonth() === 0 && date.getDate() <= 10);

export function holidayGreetingHtml(date = new Date()) {
  if (!isHolidaySeason(date)) return '';
  return '<div class="preview-placeholder-greeting" data-testid="preview-placeholder-greeting">' +
    '<span class="preview-placeholder-tree" aria-hidden="true">\uD83C\uDF84</span>' +
    'Merry Christmas and a Happy New Year!' +
    '</div>';
}
