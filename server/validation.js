const MAX_TOTAL_ANSWER_LENGTH = 20000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const todayIso = () => new Date().toISOString().slice(0, 10);

function ruDate(iso) {
  return iso.split('-').reverse().join('.');
}

function parseIsoDate(value) {
  if (!ISO_DATE.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  // Отсекает 31 февраля и прочие несуществующие даты, которые Date «переносит».
  return date.toISOString().slice(0, 10) === value ? date : null;
}

export function validateAnswers(form, incoming, options = {}) {
  const errors = {};
  const answers = [];
  const source = incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {};
  let totalLength = 0;

  for (const field of form.fields) {
    const raw = source[field.id];

    if (field.type === 'checkbox') {
      const checked = raw === true || raw === 'true' || raw === 'on' || raw === 1;
      if (field.required && !checked) {
        errors[field.id] = 'Отметьте этот пункт';
      }
      if (checked) {
        answers.push({ id: field.id, label: field.label, type: 'checkbox', value: 'Да' });
        totalLength += 2;
      }
      continue;
    }

    if (field.type === 'photo') {
      const uploadId = raw === undefined || raw === null ? '' : String(raw).trim();
      if (!uploadId) {
        if (field.required) errors[field.id] = 'Прикрепите фото';
        continue;
      }
      const upload = typeof options.getUpload === 'function' ? options.getUpload(uploadId) : null;
      if (!upload || (options.userId && upload.userId !== options.userId)) {
        errors[field.id] = 'Фото не найдено — прикрепите его заново';
        continue;
      }
      answers.push({ id: field.id, label: field.label, type: 'photo', value: upload.id });
      continue;
    }

    if (field.type === 'passport') {
      const value = raw === undefined || raw === null ? '' : String(raw).trim();
      if (!value) {
        if (field.required) errors[field.id] = 'Заполните поле';
        continue;
      }
      const numeric = Number(value.replace(',', '.'));
      if (!Number.isInteger(numeric) || numeric < field.min || numeric > field.max) {
        errors[field.id] = 'Укажите номер паспорта числом';
        continue;
      }
      const passport =
        typeof options.findPassport === 'function' ? options.findPassport(numeric) : null;
      if (!passport) {
        errors[field.id] = 'Такого паспорта нет среди ваших одобренных';
        continue;
      }
      answers.push({ id: field.id, label: field.label, type: 'passport', value: String(numeric) });
      continue;
    }

    if (field.type === 'map') {
      const value = raw === undefined || raw === null ? '' : String(raw).trim();
      if (!value) {
        if (field.required) errors[field.id] = 'Отметьте точку на карте';
        continue;
      }

      // Своя картинка карты — точка в процентах от её размеров.
      if (field.image) {
        const percent = /^(\d{1,3}(?:[.,]\d+)?)\s*%?\s*[,;]\s*(\d{1,3}(?:[.,]\d+)?)\s*%?$/.exec(
          value,
        );
        if (!percent) {
          errors[field.id] = 'Не удалось прочитать точку на карте';
          continue;
        }
        const x = Number(percent[1].replace(',', '.'));
        const y = Number(percent[2].replace(',', '.'));
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) {
          errors[field.id] = 'Точка вышла за пределы карты';
          continue;
        }
        const text = `${x.toFixed(2)}%, ${y.toFixed(2)}%`;
        answers.push({ id: field.id, label: field.label, type: 'map', value: text });
        totalLength += text.length;
        continue;
      }

      const match = /^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(value);
      if (!match) {
        errors[field.id] = 'Не удалось прочитать координаты точки';
        continue;
      }
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        errors[field.id] = 'Координаты точки вне допустимых пределов';
        continue;
      }
      const text = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      answers.push({ id: field.id, label: field.label, type: 'map', value: text });
      totalLength += text.length;
      continue;
    }

    if (field.type === 'medcard') {
      const value = raw === undefined || raw === null ? '' : String(raw).trim();
      if (!value) {
        if (field.required) errors[field.id] = 'Заполните поле';
        continue;
      }
      const numeric = Number(value.replace(',', '.'));
      if (!Number.isInteger(numeric) || numeric < field.min || numeric > field.max) {
        errors[field.id] = 'Укажите номер медкарты числом';
        continue;
      }
      const medcard =
        typeof options.findMedcard === 'function' ? options.findMedcard(numeric) : null;
      if (!medcard) {
        errors[field.id] = 'Такой медкарты нет среди ваших одобренных';
        continue;
      }
      answers.push({ id: field.id, label: field.label, type: 'medcard', value: String(numeric) });
      continue;
    }

    if (field.type === 'multiselect') {
      const rawValues = Array.isArray(raw)
        ? raw
        : typeof raw === 'string'
          ? raw.split(',')
          : [];
      const values = [...new Set(rawValues.map((item) => String(item).trim()).filter(Boolean))];

      if (values.length === 0) {
        if (field.required) errors[field.id] = 'Выберите хотя бы один вариант';
        continue;
      }
      if (values.length < (field.minSelected || 1)) {
        errors[field.id] = `Выберите минимум ${field.minSelected}`;
        continue;
      }

      const labels = [];
      let invalid = false;
      for (const value of values) {
        const option = field.options.find((item) => item.value === value);
        if (!option) {
          invalid = true;
          break;
        }
        labels.push(option.label);
      }
      if (invalid) {
        errors[field.id] = 'Выберите варианты из списка';
        continue;
      }

      const text = labels.join(', ');
      answers.push({ id: field.id, label: field.label, type: 'multiselect', value: text });
      totalLength += text.length;
      continue;
    }

    if (field.type === 'date') {
      const value = raw === undefined || raw === null ? '' : String(raw).trim();
      if (!value) {
        if (field.required) errors[field.id] = 'Заполните поле';
        continue;
      }
      if (!parseIsoDate(value)) {
        errors[field.id] = 'Укажите дату в формате ДД.ММ.ГГГГ';
        continue;
      }
      if (field.min && value < field.min) {
        errors[field.id] = `Дата не раньше ${ruDate(field.min)}`;
        continue;
      }
      if (field.max && value > field.max) {
        errors[field.id] = `Дата не позже ${ruDate(field.max)}`;
        continue;
      }
      if (field.maxToday && value > todayIso()) {
        errors[field.id] = 'Дата не может быть в будущем';
        continue;
      }
      answers.push({ id: field.id, label: field.label, type: 'date', value });
      continue;
    }

    if (field.type === 'number') {
      if (raw === undefined || raw === null || String(raw).trim() === '') {
        if (field.required) errors[field.id] = 'Заполните поле';
        continue;
      }
      const numeric = Number(String(raw).replace(',', '.'));
      if (!Number.isFinite(numeric)) {
        errors[field.id] = 'Введите число';
        continue;
      }
      if (field.integer && !Number.isInteger(numeric)) {
        errors[field.id] = 'Введите целое число';
        continue;
      }
      if (numeric < field.min || numeric > field.max) {
        errors[field.id] = `Укажите число от ${field.min} до ${field.max}`;
        continue;
      }
      const value = String(numeric);
      answers.push({ id: field.id, label: field.label, type: 'number', value });
      totalLength += value.length;
      continue;
    }

    let value = raw === undefined || raw === null ? '' : String(raw).replace(/\r\n/g, '\n').trim();

    if (!value) {
      if (field.required) errors[field.id] = 'Заполните поле';
      continue;
    }
    if (value.length > field.maxLength) {
      errors[field.id] = `Не больше ${field.maxLength} символов`;
      continue;
    }
    if (value.length < field.minLength) {
      errors[field.id] = `Минимум ${field.minLength} символов`;
      continue;
    }

    if (field.type === 'select') {
      const option = field.options.find((item) => item.value === value);
      if (!option) {
        errors[field.id] = 'Выберите вариант из списка';
        continue;
      }
      value = option.label;
    }

    answers.push({ id: field.id, label: field.label, type: field.type, value });
    totalLength += value.length;
  }

  if (totalLength > MAX_TOTAL_ANSWER_LENGTH) {
    errors._form = 'Анкета получилась слишком большой — сократите ответы.';
  }

  return { errors, answers, ok: Object.keys(errors).length === 0 };
}
