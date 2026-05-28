var DLVRSAutoPass = {
    activeManagedTabs: [],
    _mirrorListener: null,
    _inputMirrorListener: null,

    log: function(msg) {
        if (typeof dump !== 'undefined') dump("DLVRS: " + msg + "\n");
    },

    openDialog: function() {
        window.openDialog("chrome://dlvrsautopass/content/dialog.xul", "dlvrsautopass-dialog", "chrome,centerscreen,modal");
    },

    onAccept: function() {
        try {
            var tabbox = document.getElementById("mainTabs");
            var selectedIndex = tabbox.selectedIndex;
            
            var config = {
                selectedIndex: selectedIndex,
                selectAllTabs: document.getElementById("selectAllTabs") ? document.getElementById("selectAllTabs").checked : false,
                applicantIds: document.getElementById("applicant-ids") ? document.getElementById("applicant-ids").value : "",
                applicantIdsAddCat: document.getElementById("applicant-ids-add-cat") ? document.getElementById("applicant-ids-add-cat").value : "",
                resultType: document.getElementById("result-type") ? document.getElementById("result-type").value : "PASS",
                applicantIdsNewSch: document.getElementById("applicant-ids-new-sch") ? document.getElementById("applicant-ids-new-sch").value : "",
                applicantIdsAddCatSch: document.getElementById("applicant-ids-add-cat-sch") ? document.getElementById("applicant-ids-add-cat-sch").value : ""
            };

            var wm = Components.classes["@mozilla.org/appshell/window-mediator;1"]
                               .getService(Components.interfaces.nsIWindowMediator);
            var mainWindow = wm.getMostRecentWindow("navigator:browser");
            
            if (mainWindow && mainWindow.DLVRSAutoPass) {
                mainWindow.setTimeout(function() {
                    mainWindow.DLVRSAutoPass.startBatchProcess(config);
                }, 100);
                return true; 
            }
            return false;
        } catch(e) {
            alert("Error: " + e);
            return false;
        }
    },

    getIds: function(input) {
        if (!input) return [];
        return input.split("\n").map(function(s) { return s.trim(); }).filter(function(s) { return s.length > 0; });
    },

    startBatchProcess: function(config) {
        var ids = [];
        var autoUpdate = false;
        var resultType = config.resultType;

        if (config.selectedIndex === 0) {
            return this.startAutoPass(config);
        } else if (config.selectedIndex === 1) {
            ids = this.getIds(config.applicantIdsAddCat);
            autoUpdate = false; // Changed from true to false - user requested checkbox only
        } else if (config.selectedIndex === 2) {
            ids = this.getIds(config.applicantIdsNewSch);
        } else if (config.selectedIndex === 3) {
            ids = this.getIds(config.applicantIdsAddCatSch);
        }

        if (ids.length === 0) {
            alert("Please enter at least one ID.");
            return;
        }

        // Limit to 20 tabs only as requested by user to prevent crashing
        if (ids.length > 20) {
            ids = ids.slice(0, 20);
        }

        var wm = Components.classes["@mozilla.org/appshell/window-mediator;1"]
                           .getService(Components.interfaces.nsIWindowMediator);
        var mainWindow = wm.getMostRecentWindow("navigator:browser");
        var gBrowser = mainWindow.gBrowser;
        var currentUrl = gBrowser.currentURI.spec;

        this.activeManagedTabs = [];
        
        // Enable mirroring for all batch tabs to allow user-triggered actions from the first tab
        this.setupMirroring(mainWindow);
        
        this.processBatch(ids, currentUrl, gBrowser, resultType, autoUpdate, config.selectedIndex);
    },

    startAutoPass: function(config) {
        var ids = this.getIds(config.applicantIds);
        var wm = Components.classes["@mozilla.org/appshell/window-mediator;1"]
                           .getService(Components.interfaces.nsIWindowMediator);
        var gBrowser = wm.getMostRecentWindow("navigator:browser").gBrowser;
        var tabs = config.selectAllTabs ? gBrowser.tabs : [gBrowser.selectedTab];
        
        for (var i = 0; i < tabs.length; i++) {
            var doc = this.getCorrectDoc(tabs[i].linkedBrowser.contentDocument);
            if (!doc) continue;
            var rows = doc.getElementsByTagName("tr");
            var found = false;
            for (var j = 0; j < rows.length; j++) {
                var txt = rows[j].textContent || "";
                for (var k = 0; k < ids.length; k++) {
                    if (txt.indexOf(ids[k]) !== -1) {
                        var cb = rows[j].querySelector('input[type="checkbox"]');
                        if (cb) { cb.checked = true; if (!cb.checked) cb.click(); found = true; }
                    }
                }
            }
            if (found) {
                // User requested checkbox only, skipping automatic update button click
                // var btn = this.findButtonByValue(doc, "UPDATE") || this.findButtonByValue(doc, "PASS UPDATE");
                // if (btn) btn.click();
            }
        }
        alert("Batch Checks complete.");
    },

    processBatch: function(ids, url, gBrowser, resultType, autoUpdate, selectedIndex) {
        var self = this;
        var queue = [];
        
        // Step 1: Open all tabs first and pair them with IDs immediately
        for (var i = 0; i < ids.length; i++) {
            var tab = (i === 0) ? gBrowser.selectedTab : gBrowser.addTab(url);
            queue.push({ tab: tab, id: ids[i] });
            this.activeManagedTabs.push(tab);
        }

        // Step 2: Process all tabs in parallel with a slight stagger
        queue.forEach(function(item, idx) {
            setTimeout(function() {
                self.automateSingleTab(item.tab, item.id, resultType, autoUpdate, selectedIndex, function() {
                    if (idx === queue.length - 1) {
                        alert("ALL TABS INITIATED: IDs have been pasted. Please check each tab.");
                    }
                });
            }, idx * 200); // 200ms stagger between tab starts
        });
    },

    automateSingleTab: function(tab, uniqueId, resultType, autoUpdate, selectedIndex, callback) {
        var self = this;
        var browser = tab.linkedBrowser;
        
        var step_Search = function(retries) {
            if (retries > 50) { callback(); return; }
            var doc = self.getCorrectDoc(browser.contentDocument);
            var input = doc.querySelector('input[name*="applicantNo"], input[id*="applicantNo"], input[placeholder*="Application No"], input[name*="APPLICATION_NO"]');
            
            // If the document is not ready yet, wait and retry
            if (!input || !doc.body || doc.readyState !== "complete") {
                setTimeout(function() { step_Search(retries + 1); }, 1000);
                return;
            }

            input.focus();
            input.value = uniqueId;
            ['input', 'change'].forEach(function(n) {
                var e = doc.createEvent("HTMLEvents"); e.initEvent(n, true, true); input.dispatchEvent(e);
            });

            // LOGIC FOR DIFFERENT TABS
            if (selectedIndex === 2) { 
                // Tab 3 (New Schedule): Paste only and stop. User will trigger search via mirroring.
                callback();
                return;
            }

            setTimeout(function() {
                if (selectedIndex === 3) {
                    // Tab 4 (Add Cat Schedule): Simulate Enter
                    self.simulateKey(input, 13); // 13 is Enter
                    setTimeout(function() { step_Select(0); }, 2500);
                } else {
                    // Tab 2 (Add Cat AutoResult) and Tab 3 (New Schedule): Click Search button
                    var btn = self.findButtonByValue(doc, "SEARCH") || self.findButtonNextTo(input, "Search");
                    if (btn) {
                        btn.click();
                        setTimeout(function() { step_Select(0); }, 2500);
                    } else {
                        // Fallback: try Enter if search button not found
                        self.simulateKey(input, 13);
                        setTimeout(function() { step_Select(0); }, 2500);
                    }
                }
            }, 1000);
        };

        var step_Select = function(retries) {
            if (selectedIndex === 3) { callback(); return; } // Tab 4: System checks it automatically
            if (retries > 30) { callback(); return; }
            
            var doc = self.getCorrectDoc(browser.contentDocument);
            var row = self.findResultRow(doc, uniqueId);
            if (row) {
                // User requested to remove autoclick on select/deselect checkbox
                // We will now rely on mirroring from the first tab instead
                callback();
            } else {
                if (doc.body.textContent.indexOf("NO DATA FOUND") !== -1 || doc.body.textContent.indexOf("NO APPLICANTS FOUND") !== -1) {
                    callback(); // Stop if no data found to avoid infinite loop
                    return;
                }
                setTimeout(function() { step_Select(retries + 1); }, 1000);
            }
        };

        step_Search(0);
    },

    simulateKey: function(el, keyCode) {
        var doc = el.ownerDocument;
        var event = doc.createEvent("KeyboardEvent");
        if (event.initKeyEvent) {
            event.initKeyEvent("keydown", true, true, doc.defaultView, false, false, false, false, keyCode, 0);
        } else {
            // Fallback for newer versions or different environments
            Object.defineProperty(event, 'keyCode', { get: function() { return keyCode; } });
            Object.defineProperty(event, 'which', { get: function() { return keyCode; } });
            event.initEvent("keydown", true, true);
        }
        el.dispatchEvent(event);
        
        var eventUp = doc.createEvent("KeyboardEvent");
        if (eventUp.initKeyEvent) {
            eventUp.initKeyEvent("keyup", true, true, doc.defaultView, false, false, false, false, keyCode, 0);
        } else {
            eventUp.initEvent("keyup", true, true);
        }
        el.dispatchEvent(eventUp);
    },

    setupMirroring: function(mainWindow) {
        var self = this;
        var gBrowser = mainWindow.gBrowser;
        
        if (this._mirrorListener) gBrowser.removeEventListener("click", this._mirrorListener, true);
        if (this._inputMirrorListener) {
            gBrowser.removeEventListener("input", this._inputMirrorListener, true);
            gBrowser.removeEventListener("change", this._inputMirrorListener, true);
            gBrowser.removeEventListener("blur", this._inputMirrorListener, true);
        }
        
        this._mirrorListener = function(event) {
            try {
                var target = event.target;
                if (!target || !target.ownerDocument || gBrowser.selectedBrowser.contentDocument !== target.ownerDocument) return;
                var sourceTab = gBrowser.selectedTab;
                if (self.activeManagedTabs.indexOf(sourceTab) === -1) return;
                
                var isCheckbox = target.tagName === "INPUT" && (target.type === "checkbox" || target.type === "radio");
                var btnValue = (target.value || target.textContent || "").toUpperCase();
                var isSearch = btnValue.indexOf("SEARCH") !== -1;
                var isSchedule = btnValue.indexOf("SCHEDULE") !== -1;
                var isUpdate = btnValue.indexOf("UPDATE") !== -1;
                
                if (!isCheckbox && !isSearch && !isSchedule && !isUpdate) return;

                self.activeManagedTabs.forEach(function(tab) {
                    if (!tab || tab === sourceTab || !tab.linkedBrowser) return;
                    try {
                        var doc = self.getCorrectDoc(tab.linkedBrowser.contentDocument);
                        if (!doc) return;
                        if (isCheckbox) {
                            var sourceCBs = target.ownerDocument.querySelectorAll('input[type="checkbox"], input[type="radio"]');
                            var index = Array.prototype.indexOf.call(sourceCBs, target);
                            var targetCBs = doc.querySelectorAll('input[type="checkbox"], input[type="radio"]');
                            if (index !== -1 && targetCBs[index]) {
                                if (targetCBs[index].checked !== target.checked) targetCBs[index].click();
                                targetCBs[index].checked = target.checked;
                            }
                        } else if (isSearch) {
                            var btn = self.findButtonByValue(doc, "SEARCH");
                            if (!btn) {
                                var appInput = doc.querySelector('input[name*="applicantNo"], input[id*="applicantNo"]');
                                if (appInput) btn = self.findButtonNextTo(appInput, "Search");
                            }
                            if (btn) btn.click();
                        } else if (isSchedule) {
                            var btn = self.findButtonByValue(doc, "SCHEDULE");
                            if (btn) btn.click();
                        }
                    } catch(e) {}
                });
            } catch(e) {}
        };

        this._inputMirrorListener = function(event) {
            try {
                var target = event.target;
                if (!target || !target.ownerDocument || gBrowser.selectedBrowser.contentDocument !== target.ownerDocument) return;
                var sourceTab = gBrowser.selectedTab;
                if (self.activeManagedTabs.indexOf(sourceTab) === -1) return;
                
                if (target.tagName !== "INPUT" && target.tagName !== "SELECT") return;

                var name = (target.name || target.id || "").toLowerCase();
                var placeholder = (target.placeholder || "").toLowerCase();
                if (name.indexOf("applicant") !== -1 || name.indexOf("application_no") !== -1 || placeholder.indexOf("application no") !== -1) return;

                setTimeout(function() {
                    var val = target.value;
                    self.activeManagedTabs.forEach(function(tab) {
                        if (!tab || tab === sourceTab || !tab.linkedBrowser) return;
                        try {
                            var doc = self.getCorrectDoc(tab.linkedBrowser.contentDocument);
                            if (!doc) return;
                            var selector = target.tagName.toLowerCase();
                            var sourceInputs = target.ownerDocument.querySelectorAll(selector);
                            var index = Array.prototype.indexOf.call(sourceInputs, target);
                            var targetInputs = doc.querySelectorAll(selector);
                            
                            if (index !== -1 && targetInputs[index]) {
                                if (targetInputs[index].value !== val) {
                                    targetInputs[index].focus();
                                    targetInputs[index].value = val;
                                    ['input', 'change', 'blur'].forEach(function(n) {
                                        var e = doc.createEvent("HTMLEvents"); 
                                        e.initEvent(n, true, true); 
                                        targetInputs[index].dispatchEvent(e);
                                    });
                                }
                            }
                        } catch(e) {}
                    });
                }, 50);
            } catch(e) {}
        };
        
        gBrowser.addEventListener("click", this._mirrorListener, true);
        gBrowser.addEventListener("input", this._inputMirrorListener, true);
        gBrowser.addEventListener("change", this._inputMirrorListener, true);
        gBrowser.addEventListener("blur", this._inputMirrorListener, true);
    },

    getCorrectDoc: function(doc) {
        if (!doc) return null;
        var check = function(d) {
            try { return d.querySelector('input[name*="applicantNo"], input[id*="applicantNo"], input[value="SEARCH"], input[value="Search"]'); } catch(e) { return false; }
        };
        if (check(doc)) return doc;
        try {
            var f = doc.defaultView.frames;
            for (var i = 0; i < f.length; i++) {
                try { if (check(f[i].document)) return f[i].document; } catch(e) {}
            }
        } catch(e) {}
        return doc;
    },

    findResultRow: function(doc, id) {
        var rows = doc.getElementsByTagName("tr");
        for (var i = 0; i < rows.length; i++) {
            var txt = rows[i].textContent || "";
            if (txt.indexOf(id) !== -1 && rows[i].querySelector('input[type="checkbox"], input[type="radio"]')) {
                if (!rows[i].querySelector('input[name*="applicantNo"], input[id*="applicantNo"]')) return rows[i];
            }
        }
        return null;
    },

    findButtonByValue: function(doc, val) {
        var btns = doc.querySelectorAll('input[type="button"], input[type="submit"], button');
        for (var i = 0; i < btns.length; i++) {
            var v = (btns[i].value || btns[i].textContent || "").toUpperCase();
            if (v.trim() === val.toUpperCase() || v.indexOf(val.toUpperCase()) !== -1) return btns[i];
        }
        return null;
    },

    findButtonNextTo: function(input, txt) {
        var sibs = input.parentNode.querySelectorAll('input, button');
        for (var i = 0; i < sibs.length; i++) {
            var v = (sibs[i].value || sibs[i].textContent || "").toUpperCase();
            if (v.indexOf(txt.toUpperCase()) !== -1) return sibs[i];
        }
        return null;
    }
};
