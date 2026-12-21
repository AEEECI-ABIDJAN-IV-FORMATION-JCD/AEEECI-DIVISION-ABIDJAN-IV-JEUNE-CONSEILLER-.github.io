// ============================================================
    // CONFIGURATION
    // ============================================================
    const LOGO_DIVISION_URL = "assets/images/nouvelle-image.png"; // Logo officiel

    // ⚠️ Copiez l'URL exacte et la clé publique (anon / publishable)
    // depuis Supabase : Project Settings > API. Jamais la clé service_role.
    const SUPABASE_URL = "https://bmscifiyotdwzlodppon.supabase.co";
    const SUPABASE_ANON_KEY = "sb_publishable_GxnMdaCFGDJ-ZukpZlA-LQ_wcMymEkE";
    const BUCKET_CAPTURES = "captures_paiements";
    const BUCKET_TDR = "tdr_documents";

    const MOYENS_PAIEMENT_AUTORISES = [
      "Wave",
      "Orange Money",
      "MTN MoMo",
      "Moov Money",
      "Trésorier (espèces / direct)"
    ];

    // ============================================================
    // SÉCURITÉ : Échappement HTML (protection XSS)
    // ============================================================
    function escapeHtml(str) {
      if (str == null) return "";
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    }

    // ============================================================
    // INITIALISATION
    // ============================================================
    function initialiserLogo() {
      const configs = [
        { imgId: "logo-header", fallbackId: "logo-header-fallback" },
        { imgId: "logo-accueil", fallbackId: "logo-accueil-fallback" }
      ];
      configs.forEach(({ imgId, fallbackId }) => {
        const img = document.getElementById(imgId);
        const fb = document.getElementById(fallbackId);
        if (!img || !fb) return;
        const srcFinale = (LOGO_DIVISION_URL || img.getAttribute("src") || "").trim();
        if (!srcFinale) {
          img.classList.add("hidden");
          fb.classList.remove("hidden");
          return;
        }
        img.src = srcFinale;
        img.onload = () => {
          img.classList.remove("hidden");
          fb.classList.add("hidden");
        };
        img.onerror = () => {
          img.classList.add("hidden");
          fb.classList.remove("hidden");
        };
      });
    }

    const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true }
    });

    const SESSION_INACTIVITY_MS = 2 * 60 * 1000;
    const SESSION_DEADLINE_KEY = "division_session_deadline";
    let derniereActivite = Date.now();

    try {
      const deadline = Number(localStorage.getItem(SESSION_DEADLINE_KEY) || 0);
      if (deadline) {
        const restant = deadline - Date.now();
        if (restant > 0) {
          derniereActivite = Date.now() - (SESSION_INACTIVITY_MS - restant);
        } else {
          derniereActivite = Date.now() - SESSION_INACTIVITY_MS;
        }
      }
    } catch (error) {
      // L'ancien délai peut être ignoré si le stockage est indisponible.
    }

    function activerExpirationInactivite() {
      ["click", "keydown", "mousemove", "touchstart"].forEach((evenement) => {
        window.addEventListener(evenement, () => {
          derniereActivite = Date.now();
          try { localStorage.removeItem(SESSION_DEADLINE_KEY); } catch (error) {}
        }, { passive: true });
      });

      window.addEventListener("pagehide", () => {
        try { localStorage.setItem(SESSION_DEADLINE_KEY, String(Date.now() + SESSION_INACTIVITY_MS)); } catch (error) {}
      });

      setInterval(async () => {
        const { data } = await sb.auth.getSession();
        if (!data.session) return;
        if (Date.now() - derniereActivite >= SESSION_INACTIVITY_MS) {
          await sb.auth.signOut();
          try { localStorage.removeItem(SESSION_DEADLINE_KEY); } catch (error) {}
          afficherAlerte("Vous avez été déconnecté après 2 minutes d'inactivité.", "info");
        }
      }, 60 * 1000);
    }

    activerExpirationInactivite();

    let formationsCache = [];
    let inscriptionsCache = [];
    let numerosCache = [];
    let selectionIds = new Set();
    let enTraitementIds = new Set();

    // ============================================================
    // UTILITAIRES
    // ============================================================
    function afficherAlerte(message, type = "info") {
      const wrap = document.getElementById("alerte-globale");
      const box = document.getElementById("alerte-box");
      const txt = document.getElementById("alerte-texte");
      const styles = {
        success: "bg-emerald-50 border-emerald-300 text-emerald-950",
        error: "bg-rose-50 border-rose-300 text-rose-950",
        info: "bg-white border-emerald-300 text-emerald-950"
      };
      box.className = `p-4 rounded-xl border text-sm font-medium flex items-start justify-between gap-3 ${styles[type] || styles.info}`;
      txt.textContent = message;
      wrap.classList.remove("hidden");
    }

    function cacherAlerte() {
      document.getElementById("alerte-globale").classList.add("hidden");
    }

    function normaliserTelephone(tel) {
      return (tel || "").replace(/[^0-9]/g, "");
    }

    function formaterMontant(val) {
      return Number(val || 0).toLocaleString("fr-FR") + " FCFA";
    }

    // Montant à retenir pour une inscription : confirmé si renseigné, sinon envoyé
    function montantRetenu(ins) {
      return Number(ins.montant_confirme ?? ins.montant_envoye ?? 0);
    }

    // Réduit l'image avant l'envoi : moins de données mobiles, moins de stockage utilisé
    async function compresserImage(file, maxCote = 1600, qualite = 0.82) {
      try {
        const bitmap = await createImageBitmap(file);
        const ratio = Math.min(1, maxCote / Math.max(bitmap.width, bitmap.height));
        const w = Math.max(1, Math.round(bitmap.width * ratio));
        const h = Math.max(1, Math.round(bitmap.height * ratio));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(bitmap, 0, 0, w, h);
        if (bitmap.close) bitmap.close();
        const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", qualite));
        if (blob && blob.size < file.size) return blob;
        return file;
      } catch (e) {
        return file;
      }
    }

    // Anti double envoi : impose une courte pause entre deux envois depuis le même téléphone
    function tropRapide(cle, secondes) {
      try {
        const t = Number(localStorage.getItem(cle) || 0);
        return Date.now() - t < secondes * 1000;
      } catch (e) { return false; }
    }
    function marquerEnvoi(cle) {
      try { localStorage.setItem(cle, String(Date.now())); } catch (e) { /* ignoré */ }
    }

    function formaterErreurReseau(err) {
      const msg = (err && err.message) ? err.message : String(err || "");
      if (msg.toLowerCase().includes("fetch") || msg.toLowerCase().includes("network") || msg.toLowerCase().includes("cors")) {
        return "Problème de connexion. Vérifiez votre réseau et réessayez.";
      }
      if (msg.toLowerCase().includes("duplicate") || msg.includes("23505")) {
        return "Cette inscription existe déjà.";
      }
      return "Une erreur est survenue. Veuillez réessayer.";
    }

    function nettoyerCelluleCSV(val) {
      let str = String(val ?? "");
      if (/^[=+\-@]/.test(str)) {
        str = "'" + str;
      }
      return `"${str.replace(/"/g, '""')}"`;
    }

    // ============================================================
    // FORMATIONS
    // ============================================================
    async function chargerFormations() {
      try {
        const { data, error } = await sb.from("formations").select("*").order("nom", { ascending: true });
        if (error) {
          afficherAlerte("Impossible de charger les formations.", "error");
          return;
        }
        formationsCache = data || [];

        const selectForm = document.getElementById("formation_nom");
        const filtreForm = document.getElementById("filtre-formation");
        const apercu = document.getElementById("apercu-formations");

        selectForm.innerHTML = `<option value="">-- Choisir une formation --</option>` +
          formationsCache.map(f => `<option value="${escapeHtml(f.nom)}">${escapeHtml(f.nom)}</option>`).join("");

        filtreForm.innerHTML = `<option value="TOUTES">Toutes les formations</option>` +
          formationsCache.map(f => `<option value="${escapeHtml(f.nom)}">${escapeHtml(f.nom)}</option>`).join("");

        apercu.innerHTML = formationsCache.map((f, idx) => `
          <button type="button" onclick="selectionnerApercuFormation(${idx})"
            class="px-3.5 py-2 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-950 text-xs sm:text-sm font-semibold transition">
            ${escapeHtml(f.nom)}
          </button>
        `).join("");

        if (formationsCache.length > 0) selectionnerApercuFormation(0);
      } catch (e) {
        afficherAlerte("Erreur lors du chargement des formations.", "error");
      }
    }

    function selectionnerApercuFormation(idx) {
      const f = formationsCache[idx];
      if (!f) return;
      document.getElementById("detail-formation-active").innerHTML =
        `Formation sélectionnée : <strong>${escapeHtml(f.nom)}</strong>. Saisissez le <strong>montant envoyé</strong> au trésorier dans le formulaire ci-dessous et joignez votre capture.`;
      document.getElementById("formation_nom").value = f.nom;
    }

    // ============================================================
    // NUMÉROS
    // ============================================================
    async function chargerNumeros() {
      try {
        const { data, error } = await sb.from("numeros_officiels").select("*").order("created_at", { ascending: false });
        if (error) return;
        numerosCache = data || [];
        const cont = document.getElementById("liste-numeros");
        if (!numerosCache.length) {
          cont.innerHTML = `<p class="text-sm text-emerald-900/70">Aucun numéro enregistré pour le moment.</p>`;
          return;
        }
        cont.innerHTML = numerosCache.map(n => `
          <div class="p-4 rounded-xl border border-emerald-200 bg-emerald-50/50 flex flex-col justify-between gap-2">
            <div>
              <p class="text-xs font-bold uppercase text-emerald-700">${escapeHtml(n.role_contact)}</p>
              <p class="font-bold text-emerald-950">${escapeHtml(n.libelle)}</p>
            </div>
            <p class="text-base font-extrabold text-emerald-900 tracking-wide">${escapeHtml(n.telephone)}</p>
          </div>
        `).join("");
      } catch (e) { /* silencieux */ }
    }

    document.getElementById("form-numero").addEventListener("submit", async (e) => {
      e.preventDefault();
      const libelle = document.getElementById("num_libelle").value.trim().slice(0, 80);
      const role_contact = document.getElementById("num_role").value.trim().slice(0, 60);
      const telephone = document.getElementById("num_telephone").value.trim().slice(0, 20);

      if (!libelle || !role_contact || !telephone) {
        afficherAlerte("Tous les champs sont obligatoires.", "error");
        return;
      }

      const { error } = await sb.from("numeros_officiels").insert([{ libelle, role_contact, telephone }]);
      if (error) {
        afficherAlerte("Erreur lors de l'enregistrement du numéro.", "error");
        return;
      }
      e.target.reset();
      afficherAlerte("Numéro enregistré avec succès.", "success");
      await chargerNumeros();
    });

    // ============================================================
    // INSCRIPTION PARTICIPANT
    // ============================================================
    document.getElementById("form-inscription").addEventListener("submit", async (e) => {
      e.preventDefault();

      if (document.getElementById("site_web_cache").value) return;

      if (tropRapide("dernier_envoi_inscription", 30)) {
        afficherAlerte("Patiente quelques secondes avant un nouvel envoi.", "info");
        return;
      }

     if (!SUPABASE_ANON_KEY) {
  afficherAlerte("Configuration Supabase incomplète. Contactez l'administrateur.", "error");
  return;
}

      const btn = document.getElementById("btn-submit-inscription");
      const nom_complet = document.getElementById("nom_complet").value.trim().slice(0, 120);
      const formation_nom = document.getElementById("formation_nom").value;
      const numero_whatsapp = document.getElementById("numero_whatsapp").value.trim().slice(0, 20);
      const moyen_paiement = document.getElementById("moyen_paiement").value;
      const payeur_info = document.getElementById("payeur_info").value.trim().slice(0, 80);
      const montant_envoye = Number(document.getElementById("montant_envoye").value);
      const region = document.getElementById("region").value.trim().slice(0, 60);
      const district = document.getElementById("district").value.trim().slice(0, 60);
      const groupe = document.getElementById("groupe").value.trim().slice(0, 80);
      const file = document.getElementById("capture_file").files[0];

      const chiffresTel = normaliserTelephone(numero_whatsapp);
      if (!nom_complet || !formation_nom || chiffresTel.length < 8 || !moyen_paiement || !MOYENS_PAIEMENT_AUTORISES.includes(moyen_paiement) || !region || !district || !groupe || !payeur_info) {
        afficherAlerte("Veuillez renseigner correctement tous les champs obligatoires.", "error");
        return;
      }
      if (!Number.isFinite(montant_envoye) || montant_envoye <= 0 || montant_envoye > 5000000) {
        afficherAlerte("Montant invalide (entre 1 et 5 000 000 FCFA).", "error");
        return;
      }
      if (!file) {
        afficherAlerte("Veuillez joindre la capture d'écran du paiement.", "error");
        return;
      }

      const typesAutorises = ["image/jpeg", "image/png", "image/webp"];
      const extensionsAutorisees = [".jpg", ".jpeg", ".png", ".webp"];
      const nomFichier = (file.name || "").toLowerCase();
      const aBonneExtension = extensionsAutorisees.some(ext => nomFichier.endsWith(ext));

      if (!typesAutorises.includes(file.type) || !aBonneExtension) {
        afficherAlerte("Format non accepté : utilisez uniquement JPEG, PNG ou WEBP.", "error");
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        afficherAlerte("L'image est trop lourde (15 Mo maximum).", "error");
        return;
      }

      btn.disabled = true;
      btn.textContent = "Envoi en cours...";

      try {
        // Les doublons sont bloqués par la base de données (index unique).
        // Aucune vérification préalable : les visiteurs ne peuvent pas lire la table.

        const fichierFinal = await compresserImage(file);
        if (fichierFinal.size > 2 * 1024 * 1024) {
          afficherAlerte("La capture reste trop lourde après réduction. Envoie une capture d'écran plutôt qu'une photo.", "error");
          return;
        }
        const ext = fichierFinal.type === "image/png" ? "png" : (fichierFinal.type === "image/webp" ? "webp" : "jpg");
        const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const dossierSafe = formation_nom
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "_")
          .slice(0, 40) || "formation";
        const capture_path = `${dossierSafe}/${uid}.${ext}`;

        const { error: uploadError } = await sb.storage
          .from(BUCKET_CAPTURES)
          .upload(capture_path, fichierFinal, {
            contentType: fichierFinal.type,
            upsert: false,
            cacheControl: "3600"
          });

        if (uploadError) {
          afficherAlerte("Échec de l'envoi de la capture. Réessayez.", "error");
          return;
        }

        const trackingToken = crypto.randomUUID();
        const { error: insertError } = await sb.from("inscriptions").insert([{
          tracking_token: trackingToken,
          nom_complet,
          formation_nom,
          numero_whatsapp,
          region,
          district,
          groupe,
          moyen_paiement,
          payeur_info,
          montant_envoye: Math.round(montant_envoye),
          capture_path,
          statut: "en_attente"
        }]);

        if (insertError) {
          if (insertError.code === "23505") {
            afficherAlerte("Une inscription existe déjà avec ce numéro pour cette formation.", "error");
            return;
          }
          afficherAlerte(formaterErreurReseau(insertError), "error");
          return;
        }

        e.target.reset();
        marquerEnvoi("dernier_envoi_inscription");
        afficherAlerte(`Votre demande a été enregistrée. Conservez cette référence : ${trackingToken}. Vous pourrez suivre votre dossier avec cette référence et votre numéro WhatsApp.`, "success");
        document.getElementById("suivi-reference").value = trackingToken;
        document.getElementById("suivi-telephone").value = numero_whatsapp;
      } catch (err) {
        afficherAlerte("Échec de l'envoi. Veuillez réessayer.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Envoyer ma demande d'inscription";
      }
    });

    // ============================================================
    // SUIVI PUBLIC DES INSCRIPTIONS (référence secrète + téléphone)
    // ============================================================
    document.getElementById("form-suivi").addEventListener("submit", async (e) => {
      e.preventDefault();
      const reference = document.getElementById("suivi-reference").value.trim();
      const telephone = document.getElementById("suivi-telephone").value.trim();
      const cible = document.getElementById("suivi-resultat");
      cible.classList.remove("hidden");
      cible.textContent = "Recherche du dossier…";
      if (!/^[0-9a-f-]{36}$/i.test(reference)) { cible.textContent = "La référence doit être un UUID valide."; return; }
      const { data, error } = await sb.rpc("track_division_inscription", { p_token: reference, p_phone: telephone });
      if (error || !data || !data.length) { cible.textContent = "Aucun dossier correspondant. Vérifiez la référence et le numéro WhatsApp."; return; }
      const dossier = data[0];
      const libelles = { en_attente: "En attente de vérification", confirme: "Inscription confirmée", refuse: "Dossier refusé — contactez les responsables" };
      cible.innerHTML = `<strong>${escapeHtml(dossier.nom_complet)}</strong><br>Formation : ${escapeHtml(dossier.formation_nom)}<br>Statut : <strong>${escapeHtml(libelles[dossier.statut] || dossier.statut)}</strong><br>Demande reçue le : ${escapeHtml(new Date(dossier.created_at).toLocaleString("fr-FR"))}`;
    });

    // ============================================================
    // AUTHENTIFICATION ADMIN
    // ============================================================
    let roles = { responsable: false, conseiller: false, region: false, regionName: "", tdrReviewer: false };

    function basculer(id, visible) {
      const el = document.getElementById(id);
      if (el) el.classList.toggle("hidden", !visible);
    }

    async function connecter(emailId, passwordId) {
      const email = document.getElementById(emailId).value.trim();
      const password = document.getElementById(passwordId).value;
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        afficherAlerte("Identifiants incorrects.", "error");
        return;
      }
      afficherAlerte("Connexion réussie.", "success");
    }

    document.getElementById("form-login").addEventListener("submit", (e) => {
      e.preventDefault();
      connecter("login-email", "login-password");
    });

    document.getElementById("form-login-conseiller").addEventListener("submit", (e) => {
      e.preventDefault();
      connecter("login-email-conseiller", "login-password-conseiller");
    });

    document.getElementById("form-login-tdr").addEventListener("submit", (e) => {
      e.preventDefault();
      connecter("login-email-tdr", "login-password-tdr");
    });

    async function deconnexionAdmin() {
      await sb.auth.signOut();
      afficherAlerte("Session fermée.", "info");
    }

    // Savoir si la personne connectée est responsable et/ou conseiller
    async function chargerRoles(user) {
      roles = { responsable: false, conseiller: false, region: false, regionName: "", tdrReviewer: false };
      if (!user) return;
      try {
        const [r, c, region, divisionRoles] = await Promise.all([
          sb.from("responsables").select("user_id").eq("user_id", user.id).maybeSingle(),
          sb.from("conseillers").select("user_id").eq("user_id", user.id).maybeSingle(),
          sb.from("tdr_comptes_region").select("region").eq("user_id", user.id).maybeSingle(),
          sb.from("division_roles").select("role").eq("user_id", user.id)
        ]);
        roles.responsable = Boolean(r.data);
        roles.conseiller = Boolean(c.data);
        roles.region = Boolean(region.data);
        roles.regionName = region.data?.region || "";
        roles.tdrReviewer = (divisionRoles.data || []).some(({ role }) =>
          ["super_admin", "administrator", "secretary", "training_manager", "codifor"].includes(role)
        );
      } catch (e) { /* aucun rôle */ }
    }

    const TDR_STATUTS = {
      en_attente: { libelle: "En attente", classe: "bg-amber-100 text-amber-900" },
      valide: { libelle: "Validé", classe: "bg-emerald-100 text-emerald-900" },
      refuse: { libelle: "Refusé", classe: "bg-rose-100 text-rose-900" },
      corrections_demandees: { libelle: "Corrections demandées", classe: "bg-sky-100 text-sky-900" }
    };

    function badgeTdrStatut(statut) {
      const valeur = TDR_STATUTS[statut] || TDR_STATUTS.en_attente;
      return `<span class="px-2.5 py-1 rounded-full text-xs font-bold ${valeur.classe}">${valeur.libelle}</span>`;
    }

    document.getElementById("form-tdr").addEventListener("submit", async (e) => {
      e.preventDefault();
      const userResult = await sb.auth.getUser();
      const user = userResult.data?.user;
      if (userResult.error || !user || !roles.region) {
        afficherAlerte("Connectez-vous avec un compte régional autorisé avant d'envoyer un TDR.", "error");
        return;
      }

      const titre = document.getElementById("tdr-titre").value.trim();
      const district = document.getElementById("tdr-district").value.trim();
      const groupe = document.getElementById("tdr-groupe").value.trim();
      const description = document.getElementById("tdr-description").value.trim();
      const file = document.getElementById("tdr-fichier").files[0];
      if (titre.length < 3 || district.length < 2 || !file) {
        afficherAlerte("Indiquez un titre, le district concerné et joignez le TDR.", "error");
        return;
      }
      if (file.type !== "application/pdf" || !file.name.toLowerCase().endsWith(".pdf")) {
        afficherAlerte("Le document doit être un fichier PDF.", "error");
        return;
      }
      if (file.size === 0 || file.size > 10 * 1024 * 1024) {
        afficherAlerte("Le PDF doit avoir une taille maximale de 10 Mo.", "error");
        return;
      }

      const btn = document.getElementById("btn-submit-tdr");
      btn.disabled = true;
      btn.textContent = "Envoi en cours...";
      const fichierPath = `${user.id}/${crypto.randomUUID()}.pdf`;
      try {
        const { error: uploadError } = await sb.storage.from(BUCKET_TDR).upload(fichierPath, file, {
          contentType: "application/pdf",
          upsert: false,
          cacheControl: "3600"
        });
        if (uploadError) {
          afficherAlerte("Impossible de téléverser le PDF. Vérifiez votre connexion et réessayez.", "error");
          return;
        }

        const { error: insertError } = await sb.from("tdr_dossiers").insert([{
          titre,
          district,
          groupe: groupe || null,
          description: description || null,
          fichier_path: fichierPath
        }]);
        if (insertError) {
          const { error: cleanupError } = await sb.storage.from(BUCKET_TDR).remove([fichierPath]);
          if (cleanupError) console.error("Nettoyage du PDF TDR impossible:", cleanupError);
          afficherAlerte("Le PDF a été envoyé, mais le dossier n'a pas pu être enregistré. Réessayez ou contactez la Division.", "error");
          return;
        }

        e.target.reset();
        afficherAlerte("Votre TDR a été transmis à la Division. Son statut est « En attente ».", "success");
        await chargerTdrRegion();
      } catch (error) {
        console.error("Erreur d'envoi du TDR:", error);
        afficherAlerte("Échec de l'envoi du TDR. Veuillez réessayer.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Envoyer le TDR à la Division";
      }
    });

    async function ouvrirDocumentTdr(fichierPath) {
      if (typeof fichierPath !== "string" || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/i.test(fichierPath)) {
        afficherAlerte("Chemin du document invalide.", "error");
        return;
      }
      const { data, error } = await sb.storage.from(BUCKET_TDR).createSignedUrl(fichierPath, 120);
      if (error || !data?.signedUrl) {
        afficherAlerte("Impossible d'ouvrir le document TDR.", "error");
        return;
      }
      const lien = document.createElement("a");
      lien.href = data.signedUrl;
      lien.target = "_blank";
      lien.rel = "noopener noreferrer";
      lien.click();
    }

    async function chargerTdrRegion() {
      if (!roles.region) return;
      const { data, error } = await sb.from("tdr_dossiers")
        .select("id, cree_le, titre, district, groupe, description, fichier_path, statut, commentaire_division")
        .order("cree_le", { ascending: false })
        .limit(200);
      if (error) {
        afficherAlerte("Impossible de charger le suivi de vos TDR.", "error");
        return;
      }
      const cont = document.getElementById("liste-tdr-region");
      if (!data?.length) {
        cont.innerHTML = `<p class="text-sm text-violet-950/75">Vous n'avez pas encore envoyé de TDR.</p>`;
        return;
      }
      cont.innerHTML = data.map(dossier => `
        <article class="p-4 rounded-xl border border-violet-300 bg-white space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="font-bold text-violet-950">${escapeHtml(dossier.titre)}</h4>
            ${badgeTdrStatut(dossier.statut)}
          </div>
          <p class="text-sm text-violet-950/80">District : ${escapeHtml(dossier.district)}${dossier.groupe ? ` • Groupe : ${escapeHtml(dossier.groupe)}` : ""}</p>
          ${dossier.description ? `<p class="text-sm text-violet-950/80">${escapeHtml(dossier.description)}</p>` : ""}
          ${dossier.commentaire_division ? `<p class="p-3 rounded-lg bg-amber-50 text-sm text-amber-950"><strong>Retour de la Division :</strong> ${escapeHtml(dossier.commentaire_division)}</p>` : ""}
          <div class="flex flex-wrap items-center justify-between gap-2">
            <time class="text-xs text-violet-950/70">${dossier.cree_le ? new Date(dossier.cree_le).toLocaleString("fr-FR") : ""}</time>
            <button type="button" data-tdr-path="${escapeHtml(dossier.fichier_path)}" class="px-3 py-2 rounded-lg bg-violet-100 border border-violet-400 text-violet-950 text-xs font-semibold hover:bg-violet-200">
              Ouvrir mon PDF
            </button>
          </div>
        </article>
      `).join("");
      cont.querySelectorAll("[data-tdr-path]").forEach(button => {
        button.addEventListener("click", () => ouvrirDocumentTdr(button.dataset.tdrPath));
      });
    }

    async function chargerTdrAdmin() {
      if (!roles.tdrReviewer) return;
      const { data, error } = await sb.from("tdr_dossiers")
        .select("*")
        .order("cree_le", { ascending: false })
        .limit(500);
      if (error) {
        afficherAlerte("Impossible de charger les TDR. Vérifiez la migration Supabase.", "error");
        return;
      }
      const cont = document.getElementById("liste-tdr-admin");
      if (!data?.length) {
        cont.innerHTML = `<p class="text-sm text-emerald-900/70">Aucun TDR n'a encore été envoyé.</p>`;
        return;
      }
      cont.innerHTML = data.map(dossier => {
        const id = escapeHtml(dossier.id);
        const options = Object.entries(TDR_STATUTS).map(([value, meta]) =>
          `<option value="${value}" ${dossier.statut === value ? "selected" : ""}>${meta.libelle}</option>`
        ).join("");
        return `
          <article class="p-4 rounded-xl border border-violet-300 bg-white space-y-3" data-id="${id}">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 class="font-bold text-violet-950">${escapeHtml(dossier.titre)}</h4>
                <p class="text-sm text-violet-950/80">${escapeHtml(dossier.region)} • District : ${escapeHtml(dossier.district)}${dossier.groupe ? ` • Groupe : ${escapeHtml(dossier.groupe)}` : ""}</p>
              </div>
              ${badgeTdrStatut(dossier.statut)}
            </div>
            ${dossier.description ? `<p class="text-sm text-violet-950/80">${escapeHtml(dossier.description)}</p>` : ""}
            <div class="flex flex-col sm:flex-row gap-3">
              <select data-tdr-status class="rounded-lg border border-violet-300 px-3 py-2 text-sm bg-white">${options}</select>
              <input data-tdr-comment type="text" maxlength="1200" value="${escapeHtml(dossier.commentaire_division || "")}" placeholder="Retour à la région (obligatoire en cas de refus ou de corrections)"
                class="flex-1 rounded-lg border border-violet-300 px-3 py-2 text-sm" />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <time class="text-xs text-violet-950/70">${dossier.cree_le ? new Date(dossier.cree_le).toLocaleString("fr-FR") : ""}</time>
              <div class="flex gap-2">
                <button type="button" data-tdr-path="${escapeHtml(dossier.fichier_path)}" class="px-3 py-2 rounded-lg bg-violet-100 border border-violet-400 text-violet-950 text-xs font-semibold hover:bg-violet-200">Ouvrir le PDF</button>
                <button type="button" data-save-tdr class="px-3 py-2 rounded-lg bg-violet-900 text-white text-xs font-semibold hover:bg-violet-950">Enregistrer la décision</button>
              </div>
            </div>
          </article>
        `;
      }).join("");
      cont.querySelectorAll("[data-tdr-path]").forEach(button => {
        button.addEventListener("click", () => ouvrirDocumentTdr(button.dataset.tdrPath));
      });
      cont.querySelectorAll("[data-save-tdr]").forEach(button => {
        button.addEventListener("click", () => enregistrerDecisionTdr(button.closest("[data-id]")));
      });
    }

    async function enregistrerDecisionTdr(card) {
      if (!roles.tdrReviewer) {
        afficherAlerte("Seuls les responsables autorisés peuvent modifier le statut d'un TDR.", "error");
        return;
      }
      const id = card.dataset.id;
      const statut = card.querySelector("[data-tdr-status]").value;
      const commentaire = card.querySelector("[data-tdr-comment]").value.trim();
      if (["refuse", "corrections_demandees"].includes(statut) && commentaire.length < 5) {
        afficherAlerte("Ajoutez un commentaire d'au moins 5 caractères pour expliquer le refus ou les corrections demandées.", "error");
        return;
      }
      if (commentaire && commentaire.length < 5) {
        afficherAlerte("Un commentaire doit contenir au moins 5 caractères.", "error");
        return;
      }
      const userResult = await sb.auth.getUser();
      if (userResult.error || !userResult.data?.user) {
        afficherAlerte("Votre session a expiré. Reconnectez-vous.", "error");
        return;
      }
      const { error } = await sb.from("tdr_dossiers").update({
        statut,
        commentaire_division: commentaire || null,
        traite_le: statut === "en_attente" ? null : new Date().toISOString(),
        traite_par: statut === "en_attente" ? null : userResult.data.user.id
      }).eq("id", id);
      if (error) {
        afficherAlerte("Impossible d'enregistrer la décision sur ce TDR.", "error");
        return;
      }
      afficherAlerte("La décision a été enregistrée. La région la verra dans son espace.", "success");
      await chargerTdrAdmin();
    }

    async function majInterface(session) {
      const user = session && session.user ? session.user : null;
      const connecte = Boolean(user);
      await chargerRoles(user);
      const peutLireReco = roles.conseiller;

      // Espace des responsables
      basculer("form-login", !connecte);
      basculer("admin-dashboard", roles.responsable);
      basculer("admin-refus", connecte && !roles.responsable && !roles.tdrReviewer && !roles.region);
      basculer("btn-deconnexion", connecte);
      basculer("bloc-ajout-numero", roles.responsable);
      basculer("form-login-tdr", !connecte);
      basculer("tdr-dashboard", roles.region);
      basculer("tdr-role-refus", connecte && !roles.region && !roles.responsable && !roles.tdrReviewer);
      if (roles.region) document.getElementById("tdr-region-nom").textContent = roles.regionName;
      basculer("tdr-admin-dashboard", roles.tdrReviewer);

      // Espace des jeunes conseillers
      basculer("form-login-conseiller", !connecte);
      basculer("conseillers-dashboard", peutLireReco);
      basculer("conseillers-refus", connecte && !peutLireReco && !roles.region && !roles.tdrReviewer);
      basculer("btn-deconnexion-conseiller", connecte);

      if (roles.responsable) chargerDonneesAdmin();
      if (roles.tdrReviewer) chargerTdrAdmin();
      if (roles.region) chargerTdrRegion();
      if (peutLireReco) chargerRecommandations();
    }

    sb.auth.onAuthStateChange((_event, session) => {
      // setTimeout : évite de bloquer la bibliothèque Supabase pendant son propre événement
      setTimeout(() => majInterface(session), 0);
    });

    // ============================================================
    // ADMIN : DONNÉES & ACTIONS
    // ============================================================
    async function chargerDonneesAdmin() {
      const { data, error } = await sb
        .from("inscriptions")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(2000);

      if (error) {
        afficherAlerte("Erreur lors du chargement des inscriptions.", "error");
        return;
      }
      inscriptionsCache = data || [];
      await chargerTotaux();
      rendreInscriptions();
    }

    // Totaux calculés par la base de données (vue totaux_formations) : exacts quel que soit le nombre d'inscrits
    async function chargerTotaux() {
      try {
        const { data, error } = await sb.from("totaux_formations").select("*");
        if (error || !data) throw (error || new Error("vide"));

        const parFormation = {};
        formationsCache.forEach(f => { parFormation[f.nom] = 0; });
        let totalGeneral = 0;
        data.forEach(l => {
          const m = Number(l.total_confirme || 0);
          parFormation[l.formation_nom] = m;
          totalGeneral += m;
        });

        const cards = Object.entries(parFormation).map(([nom, somme]) => `
          <div class="p-4 rounded-xl bg-emerald-50 border border-emerald-200">
            <p class="text-xs font-bold uppercase text-emerald-800">${escapeHtml(nom)} (Confirmés)</p>
            <p class="text-lg font-extrabold text-emerald-950 mt-1">${escapeHtml(formaterMontant(somme))}</p>
          </div>
        `).join("");

        document.getElementById("totaux-formations").innerHTML = cards + `
          <div class="p-4 rounded-xl bg-emerald-800 text-white border border-emerald-700">
            <p class="text-xs font-bold uppercase text-emerald-100">Total général confirmé</p>
            <p class="text-xl font-black mt-1">${escapeHtml(formaterMontant(totalGeneral))}</p>
          </div>
        `;
      } catch (e) {
        calculerTotaux();
      }
    }

    function calculerTotaux() {
      const totauxParFormation = {};
      formationsCache.forEach(f => { totauxParFormation[f.nom] = 0; });

      let totalGeneral = 0;
      inscriptionsCache.forEach(ins => {
        if (ins.statut === "confirme") {
          const montant = montantRetenu(ins);
          totauxParFormation[ins.formation_nom] = (totauxParFormation[ins.formation_nom] || 0) + montant;
          totalGeneral += montant;
        }
      });

      const cards = Object.entries(totauxParFormation).map(([nom, somme]) => `
        <div class="p-4 rounded-xl bg-emerald-50 border border-emerald-200">
          <p class="text-xs font-bold uppercase text-emerald-800">${escapeHtml(nom)} (Confirmés)</p>
          <p class="text-lg font-extrabold text-emerald-950 mt-1">${escapeHtml(formaterMontant(somme))}</p>
        </div>
      `).join("");

      document.getElementById("totaux-formations").innerHTML = cards + `
        <div class="p-4 rounded-xl bg-emerald-800 text-white border border-emerald-700">
          <p class="text-xs font-bold uppercase text-emerald-100">Total général confirmé</p>
          <p class="text-xl font-black mt-1">${escapeHtml(formaterMontant(totalGeneral))}</p>
        </div>
      `;
    }

    function obtenirInscriptionsFiltrees() {
      const fForm = document.getElementById("filtre-formation").value;
      const fStat = document.getElementById("filtre-statut").value;
      return inscriptionsCache.filter(ins => {
        const okForm = fForm === "TOUTES" || ins.formation_nom === fForm;
        const okStat = fStat === "TOUS" || ins.statut === fStat;
        return okForm && okStat;
      });
    }

    function exporterCSV() {
      const lignes = obtenirInscriptionsFiltrees();
      if (!lignes.length) {
        afficherAlerte("Aucune inscription à exporter avec les filtres actuels.", "info");
        return;
      }

      const entetes = [
        "Date inscription", "Nom complet", "Formation", "Numero WhatsApp",
        "Moyen de paiement", "Payeur", "Montant envoye (FCFA)", "Montant confirme (FCFA)",
        "Region", "District", "Groupe", "Statut"
      ];

      const csvLignes = [
        entetes.map(nettoyerCelluleCSV).join(";"),
        ...lignes.map(ins => [
          ins.created_at ? new Date(ins.created_at).toLocaleString("fr-FR") : "",
          ins.nom_complet,
          ins.formation_nom,
          ins.numero_whatsapp,
          ins.moyen_paiement || "",
          ins.payeur_info,
          Number(ins.montant_envoye || 0),
          ins.montant_confirme == null ? "" : Number(ins.montant_confirme),
          ins.region,
          ins.district,
          ins.groupe,
          ins.statut
        ].map(nettoyerCelluleCSV).join(";"))
      ];

      const blob = new Blob(["\uFEFF" + csvLignes.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const lien = document.createElement("a");
      const dateStr = new Date().toISOString().slice(0, 10);
      lien.href = url;
      lien.download = `inscriptions_division_abidjan_iv_${dateStr}.csv`;
      document.body.appendChild(lien);
      lien.click();
      document.body.removeChild(lien);
      URL.revokeObjectURL(url);
      afficherAlerte(`Export CSV généré (${lignes.length} ligne(s)).`, "success");
    }

    function basculerSelection(id) {
      if (selectionIds.has(id)) selectionIds.delete(id);
      else selectionIds.add(id);
      document.getElementById("compteur-selection").textContent = String(selectionIds.size);
    }

    async function mettreAJourStatut(id, nouveauStatut) {
      if (enTraitementIds.has(id)) return false;
      enTraitementIds.add(id);
      try {
        // Seul "statut" est envoyé : traite_le et montant_confirme
        // sont remplis automatiquement par la base de données.
        const { error } = await sb
          .from("inscriptions")
          .update({ statut: nouveauStatut })
          .eq("id", id);

        if (error) throw error;
        selectionIds.delete(id);
        document.getElementById("compteur-selection").textContent = String(selectionIds.size);
        return true;
      } catch (err) {
        afficherAlerte("Erreur lors de la mise à jour du statut.", "error");
        return false;
      } finally {
        enTraitementIds.delete(id);
      }
    }

    async function actionStatutUnique(id, nouveauStatut) {
      const ok = await mettreAJourStatut(id, nouveauStatut);
      if (ok) await chargerDonneesAdmin();
    }

    async function validerSelectionMultiple() {
      const ids = Array.from(selectionIds);
      if (!ids.length) {
        afficherAlerte("Sélectionnez au moins une inscription à confirmer.", "info");
        return;
      }
      const btn = document.getElementById("btn-valider-selection");
      btn.disabled = true;

      const tailleLot = 5;
      let succes = 0;
      let echecs = 0;

      for (let i = 0; i < ids.length; i += tailleLot) {
        const lot = ids.slice(i, i + tailleLot);
        const resultats = await Promise.allSettled(lot.map(id => mettreAJourStatut(id, "confirme")));
        resultats.forEach(r => {
          if (r.status === "fulfilled" && r.value) succes++;
          else echecs++;
        });
      }

      btn.disabled = false;
      await chargerDonneesAdmin();
      afficherAlerte(`Confirmations traitées : ${succes} réussie(s)${echecs ? ", " + echecs + " échec(s)" : ""}.`, echecs ? "info" : "success");
    }

    async function voirCapture(capturePath) {
      if (!capturePath || typeof capturePath !== "string" || capturePath.includes("..")) {
        afficherAlerte("Chemin de capture invalide.", "error");
        return;
      }
      const { data, error } = await sb.storage.from(BUCKET_CAPTURES).createSignedUrl(capturePath, 120);
      if (error || !data?.signedUrl) {
        afficherAlerte("Impossible d'ouvrir la capture.", "error");
        return;
      }
      document.getElementById("image-capture-preview").src = data.signedUrl;
      document.getElementById("modale-capture").classList.remove("hidden");
    }

    function fermerModaleCapture() {
      document.getElementById("modale-capture").classList.add("hidden");
      document.getElementById("image-capture-preview").src = "";
    }

    function lienWhatsAppConfirmation(ins) {
      let digits = normaliserTelephone(ins.numero_whatsapp);
      if (digits.length === 10 && digits.startsWith("0")) {
        digits = "225" + digits;
      }
      const texte = `Bonjour ${ins.nom_complet}, votre paiement de ${formaterMontant(montantRetenu(ins))} (${ins.moyen_paiement || "paiement vérifié"}) pour la formation "${ins.formation_nom}" (Division Abidjan IV) est confirmé. Vous êtes admissible à la formation.`;
      return `https://wa.me/${digits}?text=${encodeURIComponent(texte)}`;
    }

    function badgeStatut(statut) {
      if (statut === "confirme") return `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-900">Confirmé</span>`;
      if (statut === "refuse") return `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-900">Refusé</span>`;
      return `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-white border border-emerald-300 text-emerald-900">En attente</span>`;
    }

    function rendreInscriptions() {
      const filtres = obtenirInscriptionsFiltrees();
      const cont = document.getElementById("liste-inscriptions");
      if (!filtres.length) {
        cont.innerHTML = `<p class="text-sm text-emerald-900/70">Aucune inscription correspondante.</p>`;
        return;
      }

      cont.innerHTML = filtres.map(ins => {
        const idSafe = escapeHtml(ins.id);
        const nom = escapeHtml(ins.nom_complet);
        const formation = escapeHtml(ins.formation_nom);
        const montant = escapeHtml(formaterMontant(montantRetenu(ins)));
        const moyen = escapeHtml(ins.moyen_paiement || "Non précisé");
        const whatsapp = escapeHtml(ins.numero_whatsapp);
        const payeur = escapeHtml(ins.payeur_info);
        const region = escapeHtml(ins.region);
        const district = escapeHtml(ins.district);
        const groupe = escapeHtml(ins.groupe);
        // Le bouton WhatsApp n'apparaît qu'une fois l'inscription confirmée
        const boutonWhatsApp = ins.statut === "confirme"
          ? `<a href="${lienWhatsAppConfirmation(ins)}" target="_blank" rel="noopener noreferrer"
                class="px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700">
                Envoyer la confirmation sur WhatsApp
              </a>`
          : "";

        return `
          <div class="p-4 rounded-xl border border-emerald-200 bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div class="space-y-1 text-sm">
              <div class="flex flex-wrap items-center gap-2">
                <input type="checkbox" ${selectionIds.has(ins.id) ? "checked" : ""} onchange="basculerSelection('${idSafe}')" class="w-4 h-4 rounded accent-emerald-700" />
                <strong class="text-base text-emerald-950">${nom}</strong>
                <span class="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 font-semibold text-xs text-emerald-900">${formation}</span>
                <span class="px-2 py-0.5 rounded bg-emerald-800 font-bold text-xs text-white">${montant}</span>
                <span class="px-2 py-0.5 rounded bg-emerald-100 font-semibold text-xs text-emerald-950">${moyen}</span>
                ${badgeStatut(ins.statut)}
              </div>
              <p class="text-emerald-950/85">
                WhatsApp : <strong>${whatsapp}</strong> • Payeur : <strong>${payeur}</strong>
              </p>
              <p class="text-xs text-emerald-900/70">
                Région : ${region} • District : ${district} • Groupe : ${groupe}
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button type="button" data-capture-path="${escapeHtml(ins.capture_path || '')}"
                class="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold hover:bg-emerald-100">
                Voir capture
              </button>
              <button type="button" onclick="actionStatutUnique('${idSafe}', 'confirme')"
                class="px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800">
                Valider
              </button>
              <button type="button" onclick="actionStatutUnique('${idSafe}', 'refuse')"
                class="px-3 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700">
                Refuser
              </button>
              ${boutonWhatsApp}
            </div>
          </div>
        `;
      }).join("");
      cont.querySelectorAll("[data-capture-path]").forEach(button => {
        button.addEventListener("click", () => voirCapture(button.dataset.capturePath));
      });
    }

    // ============================================================
    // BOÎTE À IDÉES (RECOMMANDATIONS DES JEUNES)
    // ============================================================
    const FORMATIONS_OPTIONS = [
      "Classe II", "Classe I", "Degré II", "Degré I", "Départ route", "Leadership",
      "Secourisme", "Technique scout", "Communication", "Informatique",
      "Entrepreneuriat", "Autre"
    ];
    const DIFFICULTES_OPTIONS = ["Horaire", "Distance", "Transport", "Manque d'information", "Autre"];

    let recommandationsCache = [];

    function creerOptions(conteneurId, name, valeurs, autreInputId) {
      const cont = document.getElementById(conteneurId);
      cont.innerHTML = valeurs.map(v => `
        <label class="flex items-center gap-2 px-3 py-2 rounded-xl border border-emerald-200 bg-white text-sm cursor-pointer hover:bg-emerald-50">
          <input type="checkbox" name="${name}" value="${escapeHtml(v)}" class="w-4 h-4 accent-emerald-700" />
          <span>${escapeHtml(v)}</span>
        </label>
      `).join("");

      // Le champ « Autre » n'apparaît que si la case « Autre » est cochée
      cont.addEventListener("change", () => {
        const autreCoche = Array.from(cont.querySelectorAll("input:checked")).some(i => i.value === "Autre");
        const champ = document.getElementById(autreInputId);
        champ.classList.toggle("hidden", !autreCoche);
        if (!autreCoche) champ.value = "";
      });
    }

    function valeursCochees(name) {
      return Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map(i => i.value);
    }

    function valeurRadio(name) {
      const el = document.querySelector(`input[name="${name}"]:checked`);
      return el ? el.value : "";
    }

    function texteOuNull(id, max) {
      const v = document.getElementById(id).value.trim().slice(0, max);
      return v ? v : null;
    }

    function nouvelleRecommandation() {
      basculer("merci-recommandation", false);
      basculer("form-recommandation", true);
      document.getElementById("idees").scrollIntoView({ behavior: "smooth" });
    }

    document.getElementById("form-recommandation").addEventListener("submit", async (e) => {
      e.preventDefault();

      if (document.getElementById("site_web_cache_2").value) return;

      if (tropRapide("dernier_envoi_reco", 30)) {
        afficherAlerte("Patiente quelques secondes avant un nouvel envoi.", "info");
        return;
      }

      if (!SUPABASE_ANON_KEY) {
  afficherAlerte("Configuration Supabase incomplète. Contactez l'administrateur.", "error");
  return;
}

      const rencontres_frequence = valeurRadio("rencontres_frequence");
      const formations_interet = valeursCochees("formations_interet");
      const difficultes = valeursCochees("difficultes");
      const ecoute_groupe = valeurRadio("ecoute_groupe");
      const formation_autre = formations_interet.includes("Autre") ? texteOuNull("formation_autre", 120) : null;
      const difficulte_autre = difficultes.includes("Autre") ? texteOuNull("difficulte_autre", 120) : null;
      const idee_projet = document.getElementById("idee_projet").value.trim().slice(0, 1000);
      const message_responsables = document.getElementById("message_responsables").value.trim().slice(0, 1500);

      if (!rencontres_frequence) {
        afficherAlerte("Choisis le rythme des rencontres divisionnaires.", "error");
        return;
      }
      if (!formations_interet.length) {
        afficherAlerte("Choisis au moins une formation qui t'intéresse.", "error");
        return;
      }
      if (formations_interet.includes("Autre") && !formation_autre) {
        afficherAlerte("Précise l'autre formation qui t'intéresse.", "error");
        return;
      }
      if (!difficultes.length) {
        afficherAlerte("Choisis au moins une difficulté.", "error");
        return;
      }
      if (difficultes.includes("Autre") && !difficulte_autre) {
        afficherAlerte("Précise l'autre difficulté.", "error");
        return;
      }
      if (!ecoute_groupe) {
        afficherAlerte("Dis-nous si tu te sens écouté dans ton groupe.", "error");
        return;
      }
      if (idee_projet.length < 5) {
        afficherAlerte("Écris ton idée de projet ou d'activité (au moins 5 caractères).", "error");
        return;
      }
      if (message_responsables.length < 5) {
        afficherAlerte("Écris un message pour les responsables (au moins 5 caractères).", "error");
        return;
      }

      const btn = document.getElementById("btn-submit-reco");
      btn.disabled = true;
      btn.textContent = "Envoi en cours...";

      try {
        const { error } = await sb.from("recommandations").insert([{
          nom: texteOuNull("reco_nom", 120),
          groupe: texteOuNull("reco_groupe", 80),
          district: texteOuNull("reco_district", 60),
          rencontres_frequence,
          formations_interet,
          formation_autre,
          difficultes,
          difficulte_autre,
          ecoute_groupe,
          idee_projet,
          message_responsables
        }]);

        if (error) {
          afficherAlerte("Envoi impossible. Vérifie les champs et réessaie.", "error");
          return;
        }

        e.target.reset();
        marquerEnvoi("dernier_envoi_reco");
        document.getElementById("formation_autre").classList.add("hidden");
        document.getElementById("difficulte_autre").classList.add("hidden");
        cacherAlerte();
        basculer("form-recommandation", false);
        basculer("merci-recommandation", true);
        document.getElementById("idees").scrollIntoView({ behavior: "smooth" });
      } catch (err) {
        afficherAlerte("Échec de l'envoi. Veuillez réessayer.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Envoyer ma recommandation";
      }
    });

    // ----- Lecture (responsables et jeunes conseillers) -----
    async function chargerRecommandations() {
      const { data, error } = await sb
        .from("recommandations")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(2000);

      if (error) {
        afficherAlerte("Erreur lors du chargement des recommandations.", "error");
        return;
      }
      recommandationsCache = data || [];
      document.getElementById("total-recommandations").textContent = String(recommandationsCache.length);
      rendreStatsRecommandations();
      rendreListeRecommandations();
    }

    function compter(valeurs) {
      const m = {};
      valeurs.forEach(v => { m[v] = (m[v] || 0) + 1; });
      return Object.entries(m).sort((a, b) => b[1] - a[1]);
    }

    function carteStats(titre, paires) {
      const lignes = paires.length
        ? paires.map(([label, n]) => `
            <div class="flex items-center justify-between gap-2 text-sm">
              <span class="text-emerald-950">${escapeHtml(label)}</span>
              <span class="px-2 py-0.5 rounded-full bg-emerald-800 text-white text-xs font-bold">${n}</span>
            </div>`).join("")
        : `<p class="text-sm text-emerald-900/70">Aucune donnée.</p>`;
      return `
        <div class="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
          <p class="text-xs font-bold uppercase text-emerald-800">${escapeHtml(titre)}</p>
          ${lignes}
        </div>`;
    }

    function rendreStatsRecommandations() {
      const r = recommandationsCache;
      document.getElementById("stats-recommandations").innerHTML =
        carteStats("Rythme des rencontres", compter(r.map(x => x.rencontres_frequence))) +
        carteStats("Se sentent écoutés dans leur groupe", compter(r.map(x => x.ecoute_groupe))) +
        carteStats("Formations demandées", compter(r.flatMap(x => x.formations_interet || []))) +
        carteStats("Difficultés rencontrées", compter(r.flatMap(x => x.difficultes || [])));
    }

    function rendreListeRecommandations() {
      const cont = document.getElementById("liste-recommandations");
      if (!recommandationsCache.length) {
        cont.innerHTML = `<p class="text-sm text-emerald-900/70">Aucune recommandation reçue pour le moment.</p>`;
        return;
      }

      cont.innerHTML = recommandationsCache.map(x => {
        const auteur = x.nom ? escapeHtml(x.nom) : "Anonyme";
        const lieu = [x.groupe, x.district].filter(Boolean).map(escapeHtml).join(" • ");
        const date = x.created_at ? escapeHtml(new Date(x.created_at).toLocaleString("fr-FR")) : "";
        const formations = (x.formations_interet || [])
          .map(f => f === "Autre" && x.formation_autre ? `Autre : ${x.formation_autre}` : f)
          .map(escapeHtml).join(", ");
        const difficultes = (x.difficultes || [])
          .map(d => d === "Autre" && x.difficulte_autre ? `Autre : ${x.difficulte_autre}` : d)
          .map(escapeHtml).join(", ");

        return `
          <div class="p-4 rounded-xl border border-emerald-200 bg-white space-y-2 text-sm">
            <div class="flex flex-wrap items-center gap-2">
              <strong class="text-base text-emerald-950">${auteur}</strong>
              ${lieu ? `<span class="text-xs text-emerald-900/70">${lieu}</span>` : ""}
              <span class="ml-auto text-xs text-emerald-900/60">${date}</span>
            </div>
            <div class="flex flex-wrap gap-2">
              <span class="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900">Rencontres : ${escapeHtml(x.rencontres_frequence)}</span>
              <span class="px-2 py-0.5 rounded bg-emerald-100 text-xs font-semibold text-emerald-950">Écouté : ${escapeHtml(x.ecoute_groupe)}</span>
            </div>
            <p><strong>Formations :</strong> ${formations}</p>
            <p><strong>Difficultés :</strong> ${difficultes}</p>
            <p><strong>Idée de projet :</strong> ${escapeHtml(x.idee_projet)}</p>
            <p><strong>Message aux responsables :</strong> ${escapeHtml(x.message_responsables)}</p>
          </div>`;
      }).join("");
    }

    creerOptions("options-formations", "formations_interet", FORMATIONS_OPTIONS, "formation_autre");
    creerOptions("options-difficultes", "difficultes", DIFFICULTES_OPTIONS, "difficulte_autre");

    // ============================================================
    // DÉMARRAGE
    // ============================================================
    initialiserLogo();
    chargerFormations();
    chargerNumeros();
