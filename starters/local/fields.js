// What this list keeps about each thing. The screen, the form and the checks
// are made from this, so most changes start and end here.
//
//   type      text, note (longer text), number, date, choice, check
//   options   the values of a choice
//   unit      shown after a number
//
// `result` is text worked out from one thing, shown under its form to copy or
// save: { label: 'Label', of: (values) => 'text' }. Null when there is none.
//
// The first field is the name of a thing and has to be text. Never reuse the
// id of a field you removed: what people saved under it is still there, and
// comes back if the field does.
export default {
  one: 'task',
  many: 'Tasks',
  // A check field that marks a thing as finished, or null.
  done: 'done',
  result: null,
  fields: [
    { id: 'name', label: 'Task', type: 'text' },
    { id: 'due', label: 'Due', type: 'date' },
    { id: 'where', label: 'Where', type: 'choice', options: ['Home', 'Work', 'Errands'] },
    { id: 'notes', label: 'Notes', type: 'note' },
    { id: 'done', label: 'Done', type: 'check' },
  ],
};
