var cleanCapturedTitle = (() => {
  // Keep the same metadata-only checks at the TalentOS capture API boundary.
  const TITLE_LABEL = /^(?:on[ -]?site|hybrid|remote|full[ -]?time|part[ -]?time|contract|temporary|employment type|workplace type|seniority level|entry[ -]?level|mid[ -]?senior[ -]?level|job details|job title|about the job|about the role|post|feed|activity|jobs?|search jobs|notifications|view job|see job|apply|apply now|save|saved|show more|see more|i(?:'m| am) interested|interested|not interested|express interest|follow|share|sign in|log in|join now|careers?)$/i;
  const PAY_CURRENCY = /(?:\b(?:US|CA|AU|NZ|HK|SG|R|C|A)\$|\p{Sc})|\b(?:USD|CAD|EUR|GBP|AUD|NZD|INR|BDT|SGD|HKD|JPY|CHF|AED|SAR|MXN|BRL|ZAR|SEK|NOK|DKK|PLN)\b/giu;
  const PAY_PERIOD = /(?:\/\s*|\b(?:per|an?|each)\s+)(?:hr|hours?|days?|weeks?|mo|months?|yrs?|years?|annum)\b|\b(?:hourly|daily|weekly|monthly|annually|annual|yearly)\b/gi;

  function cleanCapturedTitle(value) {
    if (typeof value !== 'string') return '';
    const text = value.replace(/\s+/g, ' ').trim();
    const normalized = text.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[.:!]+$/, '').trim();
    const metadata = part => {
      if (!part || TITLE_LABEL.test(part)) return true;
      // Strip salary syntax only. Any role words left over preserve the title.
      const amount = part.replace(PAY_CURRENCY, '').replace(PAY_PERIOD, '');
      return amount !== part && /\d/.test(amount) && !amount
        .replace(/\b(?:from|starting at|up to|to|salary|base pay|pay)\b/gi, '')
        .replace(/\d[,.\d]*\s*[kmb]?/gi, '')
        .replace(/[\s,./()+:\-]/g, '');
    };
    return normalized && !normalized.split(/\s*[|\u00b7\u2022]\s*/).every(metadata) ? text : '';
  }
  return cleanCapturedTitle;
})();
