// Finds likely duplicate records. No dependencies and no file access.
// Works in a browser page, in a web worker and in Node.
//
// This one file is shared, byte for byte, by three tools: the CRM Dedupe
// Auditor (crm-dedupe-auditor), the Dedupe CLI (dedupe-cli) and the GTM MCP
// server (gtmmcpserver). A test in each of them pins its hash, so a change
// here has to be made in all three together.
//
// Each record is reduced to a few signals: a cleaned name, a website domain,
// an email, a phone number, a person at a company, and a street address.
// Records that share a signal are linked, and linked records form a group.

(function (root) {
  "use strict";

  // Values people type when they have nothing to enter. These are never a signal.
  var PLACEHOLDERS = ["n/a", "na", "none", "null", "unknown", "test", "tbd", "-", ".", "x", "xx", "xxx", "?"];

  // Legal endings that do not change which company it is.
  var LEGAL_SUFFIXES = [
    "inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company",
    "gmbh", "plc", "sa", "ag", "bv", "nv", "pty", "lp", "llp", "srl", "sas", "oy", "ab", "kk",
  ];

  function text(value) {
    return value === null || value === undefined ? "" : String(value).trim();
  }

  function isPlaceholder(value) {
    return value === "" || PLACEHOLDERS.indexOf(value.toLowerCase()) !== -1;
  }

  // "The ACME Company, Inc." and "acme co" both become "acme".
  function normalizeName(value) {
    var name = text(value);
    if (isPlaceholder(name)) return "";
    name = name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/['\u2019.]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    var words = name.split(" ").filter(Boolean);
    if (words.length > 1 && words[0] === "the") words.shift();
    while (words.length > 1 && LEGAL_SUFFIXES.indexOf(words[words.length - 1]) !== -1) words.pop();
    return words.join(" ");
  }

  // "https://www.Acme.com/about?x=1" becomes "acme.com".
  function normalizeDomain(value) {
    var domain = text(value).toLowerCase();
    if (isPlaceholder(domain)) return "";
    domain = domain
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
      .replace(/^[^/@]*@/, "")
      .replace(/[/?#].*$/, "")
      .replace(/:\d+$/, "")
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : "";
  }

  function normalizeEmail(value) {
    var email = text(value).toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
  }

  // "+1 (555) 010-0199" and "555.010.0199" both become "5550100199".
  function normalizePhone(value) {
    var digits = text(value).replace(/(ext|x)\.?\s*\d+\s*$/i, "").replace(/\D/g, "");
    if (digits.length === 11 && digits[0] === "1") digits = digits.slice(1);
    if (digits.length < 7 || digits.length > 15) return "";
    if (/^(\d)\1+$/.test(digits)) return "";
    return digits;
  }

  // Mail providers anyone can sign up with. Sharing one says nothing about
  // which company a record belongs to.
  var FREE_EMAIL_DOMAINS = [
    "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
    "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.net", "mail.com",
    "yandex.com", "zoho.com", "fastmail.com", "hey.com", "qq.com", "163.com", "comcast.net", "verizon.net", "att.net",
  ];

  function isFreeEmailDomain(domain) {
    domain = text(domain).toLowerCase();
    if (FREE_EMAIL_DOMAINS.indexOf(domain) !== -1) return true;
    // Country versions such as yahoo.co.uk and hotmail.fr.
    return /^(yahoo|hotmail|outlook|live)\.[a-z.]{2,6}$/.test(domain);
  }

  // The company part of an email address, or "" for a free mail provider.
  function companyEmailDomain(value) {
    var email = normalizeEmail(value);
    if (email === "") return "";
    var domain = email.slice(email.lastIndexOf("@") + 1);
    return isFreeEmailDomain(domain) ? "" : domain;
  }

  // "José" and "jose" both become "jose". "O'Neil" becomes "oneil".
  function normalizePersonName(value) {
    var name = text(value);
    if (isPlaceholder(name)) return "";
    return name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
  }

  // One person at one company: first name, last name, and whatever says which
  // company they are at. A name with no company is not a signal, because two
  // different people can share a name.
  function personKey(record) {
    var first = normalizePersonName(record.firstName);
    var last = normalizePersonName(record.lastName);
    if (first === "" || last === "") return "";
    var company = normalizeName(record.company) || companyEmailDomain(record.email) || websiteKey(record);
    return company === "" ? "" : first + " " + last + " at " + company;
  }

  // A website cell that holds a free mail provider is not a company website.
  function websiteKey(record) {
    var domain = normalizeDomain(record.website);
    return isFreeEmailDomain(domain) ? "" : domain;
  }

  // Words in a street address that are written more than one way.
  // Suite, apartment, unit, room and "#" all mean "the part of the building".
  var ADDRESS_WORDS = {
    street: "st", str: "st", avenue: "ave", av: "ave", road: "rd", boulevard: "blvd", drive: "dr", lane: "ln",
    court: "ct", place: "pl", square: "sq", terrace: "ter", highway: "hwy", parkway: "pkwy", circle: "cir",
    trail: "trl", north: "n", south: "s", east: "e", west: "w", northeast: "ne", northwest: "nw",
    southeast: "se", southwest: "sw", suite: "unit", ste: "unit", apartment: "unit", apt: "unit", room: "unit",
    rm: "unit", number: "unit", no: "unit", floor: "fl", building: "bldg",
  };

  // "100 Main Street, Suite 200" and "100 main st. #200" both become
  // "100 main st unit 200". A line with no number in it is not used, because
  // "Main Street" alone says too little.
  function normalizeAddress(value) {
    var address = text(value);
    if (isPlaceholder(address)) return "";
    address = address
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/#/g, " unit ")
      .replace(/\bp\.?\s*o\.?\s*box\b|\bpost\s+office\s+box\b/g, "pobox")
      .replace(/['\u2019.]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    if (!/\d/.test(address)) return "";
    var words = [];
    address.split(" ").forEach(function (word) {
      var cleaned = Object.prototype.hasOwnProperty.call(ADDRESS_WORDS, word) ? ADDRESS_WORDS[word] : word;
      // "Suite #200" would otherwise say "unit" twice.
      if (cleaned === "unit" && words[words.length - 1] === "unit") return;
      words.push(cleaned);
    });
    return words.join(" ");
  }

  // "33912-1234" becomes "33912". "sw1a 1aa" becomes "SW1A1AA".
  function normalizePostal(value) {
    var postal = text(value);
    if (isPlaceholder(postal)) return "";
    postal = postal.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (/^\d{9}$/.test(postal)) postal = postal.slice(0, 5);
    return postal;
  }

  // A street address means little without the place it is in. It is paired
  // with the postal code when there is one, otherwise with the city. When the
  // file has neither column, the address cell is taken to hold the full address.
  function addressKey(record) {
    var street = normalizeAddress(record.address);
    if (street === "") return "";
    var postal = normalizePostal(record.postal);
    if (postal !== "") return street + ", " + postal;
    var city = normalizePersonName(record.city);
    if (city !== "") return street + ", " + city;
    return record.postal === undefined && record.city === undefined ? street : "";
  }

  var SIGNALS = [
    { type: "email", label: "Same email", key: function (record) { return normalizeEmail(record.email); } },
    { type: "website", label: "Same website", key: websiteKey },
    { type: "phone", label: "Same phone", key: function (record) { return normalizePhone(record.phone); } },
    { type: "name", label: "Same name", key: function (record) { return normalizeName(record.name); } },
    { type: "person", label: "Same person at the same company", key: personKey },
    // Many companies share a building, so a shared address alone only ever
    // means "needs review". It counts as its own kind of signal.
    { type: "address", label: "Same address", key: addressKey },
  ];
  // The cleaned values that say which record this is, as one line of text.
  // Two rows with the same cleaned values get the same text. Used to give a
  // duplicate group a key that does not depend on where its rows sit.
  function identityOf(record) {
    return SIGNALS.map(function (signal) {
      return signal.key(record);
    }).join("|");
  }

  // Optional. Off unless asked for, because in a list of people it groups colleagues.
  var EMAIL_DOMAIN_SIGNAL = {
    type: "emailDomain",
    label: "Same company email domain",
    key: function (record) { return companyEmailDomain(record.email); },
  };

  function activeSignals(options) {
    return options && options.emailDomains ? SIGNALS.concat([EMAIL_DOMAIN_SIGNAL]) : SIGNALS;
  }

  // The cleaned values one record is matched on, in the order the signals are
  // tried: [{ type, label, value }]. Empty values are left out. Takes the same
  // options as findDuplicates. Used to explain why two records were linked.
  function signalValues(record, options) {
    var values = [];
    activeSignals(options).forEach(function (signal) {
      var value = signal.key(record);
      if (value !== "") values.push({ type: signal.type, label: signal.label, value: value });
    });
    return values;
  }

  // options.ignore, when it is a function, is asked about every cleaned value:
  // ignore(type, value, index). A value it returns true for never links
  // records and is not reported as too common. Left out, nothing changes.
  function ignoreOf(options) {
    return options && typeof options.ignore === "function" ? options.ignore : null;
  }

  // True when two strings differ by one typed character: one added, one missing,
  // one wrong, or two neighbours swapped.
  function oneEditApart(a, b) {
    if (a === b) return false;
    if (Math.abs(a.length - b.length) > 1) return false;
    var start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    var endA = a.length;
    var endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
      endA--;
      endB--;
    }
    var leftA = a.slice(start, endA);
    var leftB = b.slice(start, endB);
    if (leftA.length + leftB.length === 1) return true;
    if (leftA.length === 1 && leftB.length === 1) return true;
    return leftA.length === 2 && leftB.length === 2 && leftA[0] === leftB[1] && leftA[1] === leftB[0];
  }

  // Finds pairs of different names that are probably the same name typed two
  // ways: "Lantern Fish" and "Lanternfish", or "Brightwell" and "Brightwel".
  // names: the distinct cleaned names. Returns pairs of positions in that list.
  //
  // Names are compared only when they start or end with the same three
  // letters, which keeps a large file fast. Short names and names that differ
  // in their digits ("Store 12", "Store 13") are never paired.
  function closeNamePairs(names) {
    var MIN_LENGTH = 6;
    var MAX_BLOCK = 300;
    var pairs = [];
    var seen = new Set();
    var compact = names.map(function (name) {
      return name.replace(/ /g, "");
    });
    var digits = compact.map(function (name) {
      return name.replace(/\D/g, "");
    });

    function add(a, b) {
      var key = a < b ? a + ":" + b : b + ":" + a;
      if (seen.has(key)) return;
      seen.add(key);
      pairs.push(a < b ? [a, b] : [b, a]);
    }

    // Same letters, different spacing.
    var bySquashed = new Map();
    compact.forEach(function (name, index) {
      if (name.length < MIN_LENGTH) return;
      if (!bySquashed.has(name)) bySquashed.set(name, []);
      bySquashed.get(name).push(index);
    });
    var distinct = [];
    bySquashed.forEach(function (members) {
      for (var i = 1; i < members.length; i++) add(members[0], members[i]);
      distinct.push(members[0]);
    });

    // One character apart.
    [
      function (name) {
        return "^" + name.slice(0, 3);
      },
      function (name) {
        return "$" + name.slice(-3);
      },
    ].forEach(function (blockKey) {
      var blocks = new Map();
      distinct.forEach(function (index) {
        var key = blockKey(compact[index]);
        if (!blocks.has(key)) blocks.set(key, []);
        blocks.get(key).push(index);
      });
      blocks.forEach(function (members) {
        if (members.length < 2 || members.length > MAX_BLOCK) return;
        for (var i = 0; i < members.length; i++) {
          for (var j = i + 1; j < members.length; j++) {
            var a = members[i];
            var b = members[j];
            if (digits[a] === digits[b] && oneEditApart(compact[a], compact[b])) add(a, b);
          }
        }
      });
    });
    return pairs;
  }

  // Says which records of one group each of its reasons ties together.
  // group: one group from findDuplicates. records: the records it was given,
  // or any list that holds the group's records at their positions.
  // options: the options findDuplicates was given.
  // Returns one entry per reason: { type, label, value, members }, members
  // being the positions of the records that hold the value. A similar name
  // ties every record with one spelling to every record with the other.
  function groupTies(group, records, options) {
    var ignore = ignoreOf(options);
    var held = group.members.map(function (member) {
      return {
        member: member,
        values: signalValues(records[member] || {}, options).filter(function (item) {
          return !(ignore && ignore(item.type, item.value, member));
        }),
      };
    });
    return group.reasons.map(function (reason) {
      var type = reason.type === "closeName" ? "name" : reason.type;
      var wanted = reason.type === "closeName" ? reason.value.split(" / ") : [reason.value];
      var members = [];
      held.forEach(function (entry) {
        var has = entry.values.some(function (item) {
          return item.type === type && wanted.indexOf(item.value) !== -1;
        });
        if (has) members.push(entry.member);
      });
      return { type: reason.type, label: reason.label, value: reason.value, members: members };
    });
  }

  // The rule findDuplicates uses for a strong pair, given the kinds of value
  // two records share: the same email, or two different kinds that agree.
  // A similar name and a shared email domain never count.
  function strongTie(types) {
    var kinds = {};
    var strong = false;
    types.forEach(function (type) {
      if (type === "email") strong = true;
      else if (type !== "closeName" && type !== "emailDomain") kinds[type] = true;
    });
    return strong || Object.keys(kinds).length >= 2;
  }

  // Union-find: tracks which records have been linked into the same group.
  function makeSets(size) {
    var parent = [];
    for (var i = 0; i < size; i++) parent.push(i);
    function find(item) {
      while (parent[item] !== item) {
        parent[item] = parent[parent[item]];
        item = parent[item];
      }
      return item;
    }
    return {
      find: find,
      union: function (a, b) {
        var rootA = find(a);
        var rootB = find(b);
        if (rootA !== rootB) parent[rootB] = rootA;
      },
    };
  }

  // records: [{ name, website, email, phone, firstName, lastName, company,
  //             address, city, postal }],
  // any field may be missing.
  // options.emailDomains: also link records whose emails share a company domain.
  // options.maxShared: a value shared by more records than this is treated as
  // too common to mean anything (a switchboard number, a parent company site).
  // options.closeNames: also link names that are spelled almost the same.
  // The ignore option: a function that names values that must never link records.
  function findDuplicates(records, options) {
    var maxShared = (options && options.maxShared) || 25;
    var ignore = ignoreOf(options);
    var closeNames = Boolean(options && options.closeNames);
    var membersByName = new Map();
    var sets = makeSets(records.length);
    var links = [];
    var addressLinks = [];
    var tooCommon = [];

    // A group is strong only when its records are tied together by strong
    // pairs: two records that share an email, or that agree on two different
    // kinds of signal. A chain of single shared values, such as one name link
    // and one phone link through a third record, is not proof on its own.
    var strongSets = makeSets(records.length);
    var pairKinds = new Map();
    var kindBits = {};
    function notePairs(type, members) {
      if (type === "emailDomain") return;
      if (type === "email") {
        for (var e = 1; e < members.length; e++) strongSets.union(members[0], members[e]);
        return;
      }
      if (!kindBits[type]) kindBits[type] = 1 << Object.keys(kindBits).length;
      var bit = kindBits[type];
      for (var a = 0; a < members.length; a++) {
        for (var b = a + 1; b < members.length; b++) {
          var key = members[a] * records.length + members[b];
          var seen = pairKinds.get(key) || 0;
          if (seen !== 0 && seen !== bit && (seen | bit) !== seen) strongSets.union(members[a], members[b]);
          pairKinds.set(key, seen | bit);
        }
      }
    }

    activeSignals(options).forEach(function (signal) {
      var byValue = new Map();
      records.forEach(function (record, index) {
        var value = signal.key(record);
        if (value === "") return;
        if (ignore && ignore(signal.type, value, index)) return;
        if (!byValue.has(value)) byValue.set(value, []);
        byValue.get(value).push(index);
      });
      byValue.forEach(function (members, value) {
        if (members.length < 2) return;
        if (members.length > maxShared) {
          tooCommon.push({ type: signal.type, label: signal.label, value: value, count: members.length });
          return;
        }
        var link = { type: signal.type, label: signal.label, value: value, members: members };
        links.push(link);
        notePairs(signal.type, members);
        // Address links are applied last, after everything else has been grouped.
        if (signal.type === "address") addressLinks.push(link);
        else for (var i = 1; i < members.length; i++) sets.union(members[0], members[i]);
      });
      if (signal.type === "name") {
        byValue.forEach(function (members, value) {
          if (members.length <= maxShared) membersByName.set(value, members);
        });
      }
    });

    if (closeNames) {
      var names = Array.from(membersByName.keys());
      closeNamePairs(names).forEach(function (pair) {
        var first = membersByName.get(names[pair[0]]);
        var second = membersByName.get(names[pair[1]]);
        sets.union(first[0], second[0]);
        links.push({
          type: "closeName",
          label: "Similar name",
          value: names[pair[0]] + " / " + names[pair[1]],
          members: first.concat(second),
        });
      });
    }

    // Many companies share a building. When a shared address is the only thing
    // joining records that were otherwise separate, the group is held together
    // by the address alone, and is marked for review however strong its other
    // matches are.
    var joinedByAddress = [];
    addressLinks.forEach(function (link) {
      var before = sets.find(link.members[0]);
      link.joins = link.members.some(function (member) {
        return sets.find(member) !== before;
      });
    });
    addressLinks.forEach(function (link) {
      for (var i = 1; i < link.members.length; i++) sets.union(link.members[0], link.members[i]);
      if (link.joins) joinedByAddress.push(link.members[0]);
    });

    var groupsByRoot = new Map();
    records.forEach(function (record, index) {
      var rootIndex = sets.find(index);
      if (!groupsByRoot.has(rootIndex)) groupsByRoot.set(rootIndex, { members: [], reasons: [] });
      groupsByRoot.get(rootIndex).members.push(index);
    });
    links.forEach(function (link) {
      groupsByRoot.get(sets.find(link.members[0])).reasons.push({
        type: link.type,
        label: link.label,
        value: link.value,
        count: link.members.length,
      });
    });

    joinedByAddress.forEach(function (member) {
      groupsByRoot.get(sets.find(member)).addressOnly = true;
    });

    var groups = [];
    groupsByRoot.forEach(function (group) {
      if (group.members.length < 2) return;
      var types = {};
      group.reasons.forEach(function (reason) {
        types[reason.type] = true;
      });
      // An exact email match, or agreement on two different kinds of signal, is strong.
      // A single shared name, website, or phone is worth a look but may be legitimate.
      // A similar name is a guess, and a shared email domain says the same thing
      // a shared website does, so neither makes a group strong.
      delete types.closeName;
      delete types.emailDomain;
      var strongRoot = strongSets.find(group.members[0]);
      var tied = group.members.every(function (member) {
        return strongSets.find(member) === strongRoot;
      });
      group.confidence = !group.addressOnly && tied && (types.email || Object.keys(types).length >= 2) ? "strong" : "review";
      delete group.addressOnly;
      groups.push(group);
    });
    groups.sort(function (a, b) {
      if (a.confidence !== b.confidence) return a.confidence === "strong" ? -1 : 1;
      if (a.members.length !== b.members.length) return b.members.length - a.members.length;
      return a.members[0] - b.members[0];
    });

    var inGroups = groups.reduce(function (sum, group) {
      return sum + group.members.length;
    }, 0);
    return {
      groups: groups,
      tooCommon: tooCommon,
      stats: {
        records: records.length,
        groups: groups.length,
        strongGroups: groups.filter(function (group) {
          return group.confidence === "strong";
        }).length,
        recordsInGroups: inGroups,
        // If every group were merged down to one record, this many would go away.
        extraRecords: inGroups - groups.length,
        shareAffected: records.length === 0 ? 0 : (inGroups / records.length) * 100,
      },
    };
  }

  // Checks a second list against the first: which incoming records already
  // exist in the base list. Uses the same exact signals as findDuplicates.
  // Similar-name matching is not used here.
  // Returns one entry per incoming record: { matched, baseIndex, reasons }.
  // baseIndex is the first base record it matched, or -1.
  // The ignore option: as in findDuplicates. The index it is given counts the
  // base records first and the incoming records after them.
  function crossCheck(base, incoming, options) {
    var maxShared = (options && options.maxShared) || 25;
    var ignore = ignoreOf(options);
    var signals = activeSignals(options).map(function (signal) {
      var byValue = new Map();
      base.forEach(function (record, index) {
        var value = signal.key(record);
        if (value === "") return;
        if (ignore && ignore(signal.type, value, index)) return;
        if (!byValue.has(value)) byValue.set(value, []);
        byValue.get(value).push(index);
      });
      return { signal: signal, byValue: byValue };
    });
    var matchedCount = 0;
    var rows = incoming.map(function (record, position) {
      var reasons = [];
      var baseIndex = -1;
      signals.forEach(function (entry) {
        var value = entry.signal.key(record);
        if (value === "") return;
        if (ignore && ignore(entry.signal.type, value, base.length + position)) return;
        var members = entry.byValue.get(value);
        // A value on too many base records is a default, not a match.
        if (!members || members.length > maxShared) return;
        reasons.push({ type: entry.signal.type, label: entry.signal.label, value: value, count: members.length });
        if (baseIndex === -1) baseIndex = members[0];
      });
      if (reasons.length > 0) matchedCount++;
      return { matched: reasons.length > 0, baseIndex: baseIndex, reasons: reasons };
    });
    return {
      rows: rows,
      stats: {
        incoming: incoming.length,
        matched: matchedCount,
        fresh: incoming.length - matchedCount,
        shareMatched: incoming.length === 0 ? 0 : (matchedCount / incoming.length) * 100,
      },
    };
  }

  // Suggests which record in each group to keep when the rest are merged into it.
  // rows: the file's rows, each an array of cells.
  // options.rule: "complete" keeps the record with the most filled-in cells.
  //   "oldest" and "newest" go by the date in options.dateColumn, and fall back
  //   to the most complete record when no date in the group can be read.
  // Ties go to the record that comes first in the file.
  // Returns one row position per group, in the same order as the groups.
  function chooseKeepers(groups, rows, options) {
    var rule = (options && options.rule) || "complete";
    var dateColumn = options && options.dateColumn >= 0 ? options.dateColumn : -1;

    function filled(index) {
      var count = 0;
      rows[index].forEach(function (cell) {
        if (!isPlaceholder(text(cell))) count++;
      });
      return count;
    }
    function time(index) {
      // options.dateColumnOf: for rows that come from several files, the
      // position of the date column in the file each row came from.
      var column = options && options.dateColumnOf ? options.dateColumnOf(index) : dateColumn;
      if (!(column >= 0)) return NaN;
      var value = text(rows[index][column]);
      return value === "" ? NaN : Date.parse(value);
    }

    return groups.map(function (group) {
      var best = -1;
      if (rule === "oldest" || rule === "newest") {
        var bestTime = NaN;
        group.members.forEach(function (member) {
          var when = time(member);
          if (isNaN(when)) return;
          if (isNaN(bestTime) || (rule === "oldest" ? when < bestTime : when > bestTime)) {
            bestTime = when;
            best = member;
          }
        });
        if (best !== -1) return best;
      }
      var bestFilled = -1;
      group.members.forEach(function (member) {
        var count = filled(member);
        if (count > bestFilled) {
          bestFilled = count;
          best = member;
        }
      });
      return best;
    });
  }

  // Guesses which column holds dates such as "Created Date". Returns -1 if none.
  function guessDateColumn(headers) {
    var patterns = [/^created(\s*(date|at|on))?$/i, /creat/i, /date|modified|updated/i];
    for (var p = 0; p < patterns.length; p++) {
      for (var i = 0; i < headers.length; i++) {
        if (patterns[p].test(headers[i].trim())) return i;
      }
    }
    return -1;
  }

  // Guesses which column holds each signal from its header text.
  function guessColumns(headers) {
    var patterns = {
      name: [/^(account|company|organi[sz]ation)\s*name$/i, /^(company|account|organi[sz]ation)$/i, /^(full\s*)?name$/i, /^(?!.*(owner|campaign|user|file|first|last|given|family|middle|nick|manager|assigned|created|modified|source|product|stage|list|form|rep\b)).*name/i],
      website: [/^(website|web\s*site|domain|url)$/i, /website|domain|url|web/i],
      email: [/^e-?mail(\s*address)?$/i, /e-?mail/i],
      phone: [/^(phone|telephone|mobile)(\s*number)?$/i, /phone|mobile|tel/i],
      firstName: [/^(first|given)[\s_]*name$/i, /^first$/i],
      lastName: [/^(last|family)[\s_]*name$/i, /^(last|surname)$/i],
      company: [/^(company|account|organi[sz]ation)([\s_]*name)?$/i, /company|account|organi[sz]ation|employer/i],
    };
    var guess = {};
    Object.keys(patterns).forEach(function (type) {
      guess[type] = -1;
      for (var p = 0; p < patterns[type].length && guess[type] === -1; p++) {
        for (var i = 0; i < headers.length; i++) {
          if (patterns[type][p].test(headers[i].trim())) {
            guess[type] = i;
            break;
          }
        }
      }
    });
    // A company column is only needed beside a person. Without first and last
    // name columns it would repeat the name column.
    if (guess.firstName === -1 || guess.lastName === -1) guess.firstName = guess.lastName = guess.company = -1;
    else if ([guess.company, guess.firstName, guess.lastName].indexOf(guess.name) !== -1) guess.name = -1;
    return guess;
  }

  // Guesses the street address, city and postal code columns, and only when
  // the headers leave no doubt. A file with both a billing and a shipping
  // street is left for the person to choose. Returns { address, city, postal },
  // each a column position or -1.
  function guessAddressColumns(headers) {
    var owner = "((billing|mailing|shipping|primary|business|office)[\\s_]*)?";
    function matching(pattern) {
      var found = [];
      headers.forEach(function (header, index) {
        if (pattern.test(header.trim())) found.push(index);
      });
      return found;
    }
    var streets = matching(new RegExp("^" + owner + "(street([\\s_]*address)?|address([\\s_]*(line[\\s_]*)?1)?)$", "i"));
    var guess = {};
    guess.address = streets.length === 1 ? streets[0] : -1;
    guess.city = guess.postal = -1;
    if (guess.address !== -1) {
      var prefix = (headers[guess.address].trim().match(new RegExp("^" + owner, "i")) || [""])[0].toLowerCase();
      [
        ["city", "(city|town)"],
        ["postal", "(zip|zip[\\s_]*code|postal[\\s_]*code|post[\\s_]*code|postcode|postal|zip\\/postal[\\s_]*code)"],
      ].forEach(function (entry) {
        var found = matching(new RegExp("^" + owner + entry[1] + "$", "i"));
        // Several city columns: take the one that goes with the address column.
        if (found.length > 1) {
          found = found.filter(function (index) {
            return headers[index].trim().toLowerCase().indexOf(prefix) === 0 && prefix !== "";
          });
        }
        if (found.length === 1) guess[entry[0]] = found[0];
      });
    }
    return guess;
  }

  var api = {
    findDuplicates: findDuplicates,
    chooseKeepers: chooseKeepers,
    crossCheck: crossCheck,
    isFreeEmailDomain: isFreeEmailDomain,
    guessColumns: guessColumns,
    guessAddressColumns: guessAddressColumns,
    identityOf: identityOf,
    signalValues: signalValues,
    groupTies: groupTies,
    strongTie: strongTie,
    guessDateColumn: guessDateColumn,
    isPlaceholder: function (value) {
      return isPlaceholder(text(value));
    },
    normalizeName: normalizeName,
    normalizePersonName: normalizePersonName,
    normalizeDomain: normalizeDomain,
    normalizeEmail: normalizeEmail,
    normalizePhone: normalizePhone,
    normalizeAddress: normalizeAddress,
    normalizePostal: normalizePostal,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DedupeMatch = api;
})(typeof self !== "undefined" ? self : this);
