(function () {
  'use strict';

  var CATEGORIES = {
    bug: 'Something is broken',
    suggestion: 'Feature suggestion',
    other: 'Something else'
  };
  var CONTENT_MAX = 2000;
  var CONTACT_MAX = 200;
  var PAGE_PATH_MAX = 300;

  function isValidCategory(value) {
    return Object.prototype.hasOwnProperty.call(CATEGORIES, value);
  }

  function errorMessage(status, data) {
    var code = data && typeof data.error === 'string' ? data.error : '';
    if (status === 429) return 'Too many messages in a short time. Please try again later.';
    if (status === 413) return 'Your message is too long. Please shorten it and try again.';
    if (status === 403) return 'This page cannot send feedback.';
    if (status === 503) return 'Feedback is temporarily unavailable. Please try again later.';
    if (status >= 500) return 'Something went wrong on our side. Please try again later.';
    if (status === 400) {
      var known = {
        'Invalid category': 'Please choose a topic.',
        'Message content is required': 'Please write a message.',
        'Message content is too long': 'Your message cannot be longer than ' + CONTENT_MAX + ' characters.',
        'Contact is too long': 'Contact details cannot be longer than ' + CONTACT_MAX + ' characters.',
        'Page path is too long': 'This page address is too long to attach to a message.',
        'Payload too large': 'Your message is too long. Please shorten it and try again.',
        'Invalid request': 'The message could not be read. Please refresh the page and try again.'
      };
      return known[code] || 'Please check your message and try again.';
    }
    return 'Sending failed. Please try again later.';
  }

  function mountForm(mount) {
    if (!mount || mount.getAttribute('data-guest-message-ready') === 'true') return;
    mount.setAttribute('data-guest-message-ready', 'true');

    var isDetails = mount.tagName === 'DETAILS';
    if (isDetails) {
      Array.prototype.slice.call(mount.children).forEach(function (child) {
        if (child.tagName !== 'SUMMARY') mount.removeChild(child);
      });
    } else {
      while (mount.firstChild) mount.removeChild(mount.firstChild);
      var heading = document.createElement('h2');
      heading.id = 'guest-message-heading';
      heading.textContent = 'Send feedback';
      mount.appendChild(heading);
    }

    var intro = document.createElement('p');
    intro.className = 'guest-message-intro';
    intro.textContent = 'Found a bug or have an idea? Leave a message below. No account needed, and contact details are optional.';

    var form = document.createElement('form');
    form.className = 'guest-message-form';
    form.noValidate = true;

    var categoryField = document.createElement('div');
    categoryField.className = 'guest-message-field guest-message-field-category';
    var categoryLabel = document.createElement('label');
    categoryLabel.setAttribute('for', 'guest-message-category');
    categoryLabel.textContent = 'Topic (required)';
    var category = document.createElement('select');
    category.id = 'guest-message-category';
    category.name = 'category';
    category.required = true;
    var placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose a topic';
    category.appendChild(placeholder);
    Object.keys(CATEGORIES).forEach(function (key) {
      var option = document.createElement('option');
      option.value = key;
      option.textContent = CATEGORIES[key];
      category.appendChild(option);
    });
    categoryField.appendChild(categoryLabel);
    categoryField.appendChild(category);

    var contentField = document.createElement('div');
    contentField.className = 'guest-message-field guest-message-field-content';
    var contentLabel = document.createElement('label');
    contentLabel.setAttribute('for', 'guest-message-content');
    contentLabel.textContent = 'Message (required)';
    var content = document.createElement('textarea');
    content.id = 'guest-message-content';
    content.name = 'content';
    content.rows = 4;
    content.maxLength = CONTENT_MAX;
    content.required = true;
    content.placeholder = 'What happened, or what would you like to see improved?';
    content.setAttribute('aria-describedby', 'guest-message-content-hint');
    var contentHint = document.createElement('p');
    contentHint.id = 'guest-message-content-hint';
    contentHint.className = 'guest-message-hint';
    contentHint.textContent = 'Up to ' + CONTENT_MAX + ' characters.';
    contentField.appendChild(contentLabel);
    contentField.appendChild(content);
    contentField.appendChild(contentHint);

    var contactField = document.createElement('div');
    contactField.className = 'guest-message-field guest-message-field-contact';
    var contactLabel = document.createElement('label');
    contactLabel.setAttribute('for', 'guest-message-contact');
    contactLabel.textContent = 'Contact (optional)';
    var contact = document.createElement('input');
    contact.type = 'text';
    contact.id = 'guest-message-contact';
    contact.name = 'contact';
    contact.maxLength = CONTACT_MAX;
    contact.autocomplete = 'email';
    contact.placeholder = 'Email or another way to reach you';
    var contactHint = document.createElement('p');
    contactHint.className = 'guest-message-hint';
    contactHint.textContent = 'Only used to reply to your message.';
    contactField.appendChild(contactLabel);
    contactField.appendChild(contact);
    contactField.appendChild(contactHint);

    var submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'guest-message-submit';
    submit.textContent = 'Send feedback';

    var status = document.createElement('p');
    status.id = 'guest-message-status';
    status.className = 'guest-message-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    form.appendChild(categoryField);
    form.appendChild(contentField);
    form.appendChild(contactField);
    form.appendChild(submit);
    form.appendChild(status);
    mount.appendChild(intro);
    mount.appendChild(form);

    function setStatus(message, kind) {
      status.textContent = message;
      status.classList.remove('is-success', 'is-error');
      if (kind) status.classList.add(kind);
    }

    var submitting = false;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (submitting) return;

      var categoryValue = category.value;
      if (!isValidCategory(categoryValue)) {
        setStatus('Please choose a topic.', 'is-error');
        category.focus();
        return;
      }

      var contentValue = content.value.trim();
      if (!contentValue) {
        setStatus('Please write a message.', 'is-error');
        content.focus();
        return;
      }
      if (contentValue.length > CONTENT_MAX) {
        setStatus('Your message cannot be longer than ' + CONTENT_MAX + ' characters.', 'is-error');
        content.focus();
        return;
      }

      var contactValue = contact.value.trim();
      if (contactValue.length > CONTACT_MAX) {
        setStatus('Contact details cannot be longer than ' + CONTACT_MAX + ' characters.', 'is-error');
        contact.focus();
        return;
      }

      if (typeof window.fetch !== 'function') {
        setStatus('This browser cannot send feedback.', 'is-error');
        return;
      }

      var pagePath = (window.location && window.location.pathname) || '/';
      if (pagePath.length > PAGE_PATH_MAX) pagePath = pagePath.slice(0, PAGE_PATH_MAX);

      var payload = {
        category: categoryValue,
        content: contentValue,
        page_path: pagePath
      };
      if (contactValue) payload.contact = contactValue;

      submitting = true;
      var originalLabel = submit.textContent;
      submit.disabled = true;
      submit.textContent = 'Sending…';
      submit.setAttribute('aria-busy', 'true');
      setStatus('', '');

      window.fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(function (response) {
        return response.text().then(function (text) {
          var data = null;
          if (text) {
            try { data = JSON.parse(text); } catch (error) { data = null; }
          }
          return { ok: response.ok, status: response.status, data: data };
        });
      }).then(function (result) {
        if (result.ok) {
          form.reset();
          setStatus('Thanks — your message was sent.', 'is-success');
        } else {
          setStatus(errorMessage(result.status, result.data), 'is-error');
        }
      }).catch(function () {
        setStatus('Network error. Please check your connection and try again.', 'is-error');
      }).then(function () {
        submitting = false;
        submit.disabled = false;
        submit.textContent = originalLabel;
        submit.removeAttribute('aria-busy');
      });
    });
  }

  function openFromHash() {
    var mount = document.querySelector('[data-guest-message]');
    if (mount && mount.tagName === 'DETAILS' && mount.id && window.location.hash === '#' + mount.id) {
      mount.open = true;
    }
  }

  function init() {
    var mount = document.querySelector('[data-guest-message]');
    if (mount) mountForm(mount);
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
