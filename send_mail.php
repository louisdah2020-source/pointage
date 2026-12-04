<?php
use PHPMailer\PHPMailer\PHPMailer;
use PHPMailer\PHPMailer\Exception;

header('Content-Type: application/json; charset=utf-8');

function respond($status, $body) {
    http_response_code($status);
    echo json_encode($body);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    respond(405, ['success' => false, 'message' => 'Méthode non autorisée.']);
}

$mailToken = getenv('MAIL_ENDPOINT_TOKEN') ?: '';
$headers = function_exists('getallheaders') ? getallheaders() : [];
$authorization = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
if ($authorization === '') {
    foreach ($headers as $name => $value) {
        if (strcasecmp($name, 'Authorization') === 0) {
            $authorization = $value;
            break;
        }
    }
}
if ($mailToken === '') {
    respond(503, ['success' => false, 'message' => 'Le service de courriel n’est pas configuré.']);
}
if (!hash_equals('Bearer ' . $mailToken, $authorization)) {
    respond(401, ['success' => false, 'message' => 'Non autorisé.']);
}

$data = json_decode(file_get_contents('php://input'), true);
if (!is_array($data) || !isset($data['recipients']) || !is_array($data['recipients']) || !$data['recipients']) {
    respond(400, ['success' => false, 'message' => 'Données de courriel invalides.']);
}

$smtpHost = getenv('SMTP_HOST') ?: '';
$smtpUsername = getenv('SMTP_USERNAME') ?: '';
$smtpPassword = getenv('SMTP_PASSWORD') ?: '';
if ($smtpHost === '' || $smtpUsername === '' || $smtpPassword === '') {
    respond(503, ['success' => false, 'message' => 'La configuration SMTP est incomplète.']);
}

$autoloadPath = __DIR__ . '/vendor/autoload.php';
if (!is_file($autoloadPath)) {
    respond(503, ['success' => false, 'message' => 'PHPMailer n’est pas installé sur le serveur.']);
}
require $autoloadPath;
$mail = new PHPMailer(true);

try {
    $mail->isSMTP();
    $mail->Host       = $smtpHost;
    $mail->SMTPAuth   = true;
    $mail->Username   = $smtpUsername;
    $mail->Password   = $smtpPassword;
    $encryption = strtolower(getenv('SMTP_ENCRYPTION') ?: 'ssl');
    if (!in_array($encryption, ['ssl', 'tls'], true)) {
        respond(503, ['success' => false, 'message' => 'Le chiffrement SMTP doit être ssl ou tls.']);
    }
    $mail->SMTPSecure = $encryption === 'tls' ? PHPMailer::ENCRYPTION_STARTTLS : PHPMailer::ENCRYPTION_SMTPS;
    $mail->Port       = (int) (getenv('SMTP_PORT') ?: ($encryption === 'tls' ? 587 : 465));
    $mail->setFrom($smtpUsername, 'Système Pointage');

    // Destinataires
    foreach ($data['recipients'] as $email) {
        if (!is_string($email) || !filter_var(trim($email), FILTER_VALIDATE_EMAIL)) {
            respond(400, ['success' => false, 'message' => 'Adresse destinataire invalide.']);
        }
        $mail->addAddress(trim($email));
    }

    // --- EMBARQUER LE LOGO ---
    $logoPath = __DIR__ . '/logo.jpg';
    if (is_file($logoPath)) {
        $mail->addEmbeddedImage($logoPath, 'logo_entreprise');
    }

    if (isset($data['isPromisePerformanceAlert']) && $data['isPromisePerformanceAlert']) {
        if (empty($data['items']) || !is_array($data['items']) || empty($data['date'])) {
            respond(400, ['success' => false, 'message' => 'Données d’alerte TX Promesse invalides.']);
        }

        $rows = '';
        foreach ($data['items'] as $item) {
            if (!is_array($item) ||
                !isset($item['name'], $item['campaign'], $item['rate'], $item['period_end'], $item['level'], $item['message']) ||
                !is_numeric($item['rate']) || !in_array($item['level'], ['RED', 'ORANGE'], true)) {
                respond(400, ['success' => false, 'message' => 'Ligne d’alerte TX Promesse invalide.']);
            }
            $isRed = $item['level'] === 'RED';
            $color = $isRed ? '#d9534f' : '#d98e04';
            $label = $isRed ? 'ROUGE — sous 2,01' : 'ORANGE — de 2,01 à 2,80';
            $rows .= '
            <tr style="border-bottom: 1px solid #eee;">
                <td style="padding: 10px; font-weight: bold;">' . htmlspecialchars($item['name']) . '</td>
                <td style="padding: 10px;">' . htmlspecialchars($item['campaign']) . '</td>
                <td style="padding: 10px;">' . htmlspecialchars($item['period_end']) . '</td>
                <td style="padding: 10px; color: ' . $color . '; font-weight: bold;">' .
                    number_format((float) $item['rate'], 2, ',', ' ') . '</td>
                <td style="padding: 10px; color: ' . $color . '; font-weight: bold;">' . $label . '</td>
                <td style="padding: 10px;">' . htmlspecialchars($item['message']) . '</td>
            </tr>';
        }

        $mail->Subject = 'Alerte TX Promesse : agents sous le seuil - ' . htmlspecialchars($data['date']);
        $body = '
        <div style="font-family: Arial, sans-serif; color: #333; max-width: 1000px; margin: 0 auto; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
            <div style="background-color: #2e3192; color: #ffffff; padding: 20px; text-align: center;">
                <img src="cid:logo_entreprise" alt="Logo" style="max-width: 120px; margin-bottom: 10px;">
                <h2 style="margin: 0;">Alerte quotidienne TX Promesse - ' . htmlspecialchars($data['date']) . '</h2>
            </div>
            <div style="padding: 20px;">
                <p>Agents actifs dont le TX Promesse est inférieur ou égal à 2,80 :</p>
                <table style="width: 100%; border-collapse: collapse; text-align: left;">
                    <thead><tr style="background-color: #f8f9fa;">
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Agent</th>
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Campagne</th>
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Période arrêtée au</th>
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">TX Promesse</th>
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Niveau</th>
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Message à transmettre</th>
                    </tr></thead>
                    <tbody>' . $rows . '</tbody>
                </table>
            </div>
        </div>';
    } elseif (isset($data['isAttendanceCheck']) && $data['isAttendanceCheck']) {
        $mail->Subject = "Bilan des retards et absences - " . htmlspecialchars($data['date']);

        $rows = '';
        foreach ($data['items'] as $item) {
            $statusColor = $item['status'] === 'EN RETARD' ? '#d98e04' : '#d9534f';
            $rows .= '
            <tr style="border-bottom: 1px solid #eee;">
                <td style="padding: 10px; font-weight: bold;">' . htmlspecialchars($item['name']) . '</td>
                <td style="padding: 10px;">' . htmlspecialchars($item['arrivee']) . '</td>
                <td style="padding: 10px; color: ' . $statusColor . '; font-weight: bold;">' . htmlspecialchars($item['status']) . '</td>
            </tr>';
        }
        if (!$rows) {
            $rows = '<tr><td colspan="3" style="padding: 12px; text-align: center; color: #00856a;">Aucun retard ni agent absent/non pointé à 11 h.</td></tr>';
        }

        $body = '
        <div style="font-family: Arial, sans-serif; color: #333; max-width: 800px; margin: 0 auto; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
            <div style="background-color: #2e3192; color: #ffffff; padding: 20px; text-align: center;">
                <img src="cid:logo_entreprise" alt="Logo" style="max-width: 120px; margin-bottom: 10px;">
                <h2 style="margin: 0;">Bilan des retards et absences - ' . htmlspecialchars($data['date']) . ' (11 h)</h2>
            </div>
            <div style="padding: 20px;">
                <table style="width: 100%; border-collapse: collapse; text-align: left;">
                    <thead><tr style="background-color: #f8f9fa;">
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Agent</th>
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Arrivée</th>
                        <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Situation</th>
                    </tr></thead>
                    <tbody>' . $rows . '</tbody>
                </table>
            </div>
        </div>';
    } elseif (isset($data['isSummary']) && $data['isSummary']) {
        // --- MODE RÉCAPITULATIF JOURNALIER ---
        $mail->Subject = "Récapitulatif Journalier des Pointages - " . $data['date'];
        
        $rows = "";
        foreach($data['items'] as $item) {
            $statusColor = ($item['status'] === 'PRESENT') ? '#00b894' : '#d9534f';
            $rows .= '
            <tr style="border-bottom: 1px solid #eee;">
                <td style="padding: 10px; font-weight: bold;">' . htmlspecialchars($item['name']) . '</td>
                <td style="padding: 10px;">' . htmlspecialchars($item['arrivee']) . '</td>
                <td style="padding: 10px;">' . htmlspecialchars($item['depart']) . '</td>
                <td style="padding: 10px; font-weight: bold;">' . htmlspecialchars($item['total']) . 'h</td>
                <td style="padding: 10px; color: '.$statusColor.'; font-weight: bold;">' . htmlspecialchars($item['status']) . '</td>
            </tr>';
        }

        $body = '
        <div style="font-family: Arial, sans-serif; color: #333; max-width: 800px; margin: 0 auto; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
            <div style="background-color: #2e3192; color: #ffffff; padding: 20px; text-align: center;">
                <img src="cid:logo_entreprise" alt="Logo" style="max-width: 120px; margin-bottom: 10px;">
                <h2 style="margin: 0;">Rapport Journalier - ' . $data['date'] . '</h2>
            </div>
            <div style="padding: 20px;">
                <table style="width: 100%; border-collapse: collapse; text-align: left;">
                    <thead>
                        <tr style="background-color: #f8f9fa;">
                            <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Agent</th>
                            <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Arrivée</th>
                            <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Départ</th>
                            <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Total</th>
                            <th style="padding: 10px; border-bottom: 2px solid #2e3192;">Statut</th>
                        </tr>
                    </thead>
                    <tbody>' . $rows . '</tbody>
                </table>
            </div>
        </div>';
    } else {
        // --- MODE ALERTE INDIVIDUELLE (EXISTANT) ---
        $mail->Subject = "Alerte Pointage : " . htmlspecialchars($data['statusType']) . " - " . htmlspecialchars($data['name']);
        $body = '
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
            <div style="background-color: #2e3192; color: #ffffff; padding: 20px; text-align: center;">
                <img src="cid:logo_entreprise" alt="Logo Entreprise" style="max-width: 150px; margin-bottom: 10px;">
                <h2 style="margin: 0; font-size: 24px;">Alerte Pointage Système</h2>
            </div>
            <div style="padding: 20px;">
                <p>Une nouvelle alerte de pointage a été enregistrée :</p>
                <table style="width: 100%; border-collapse: collapse;">
                    <tr><td style="padding: 8px; border: 1px solid #ddd; font-weight: bold;">Agent :</td><td style="padding: 8px; border: 1px solid #ddd;">' . htmlspecialchars($data['name']) . '</td></tr>
                    <tr><td style="padding: 8px; border: 1px solid #ddd; font-weight: bold;">Heure :</td><td style="padding: 8px; border: 1px solid #ddd;">' . htmlspecialchars($data['time']) . '</td></tr>
                    <tr><td style="padding: 8px; border: 1px solid #ddd; font-weight: bold;">Statut :</td><td style="padding: 8px; border: 1px solid #ddd; color: #d9534f; font-weight: bold;">' . htmlspecialchars($data['statusType']) . '</td></tr>';
        if (!empty($data['motif'])) {
            $body .= '<tr><td style="padding: 8px; border: 1px solid #ddd; font-weight: bold;">Motif :</td><td style="padding: 8px; border: 1px solid #ddd;">' . htmlspecialchars($data['motif']) . '</td></tr>';
        }
        $body .= '</table></div></div>';
    }

    $mail->Body = $body;
    $mail->isHTML(true);

    $mail->send();
    respond(200, ['success' => true, 'message' => 'Courriel envoyé.']);
} catch (Exception $e) {
    error_log('Échec SMTP du système de pointage : ' . $mail->ErrorInfo);
    respond(502, ['success' => false, 'message' => 'Le serveur SMTP a refusé l’envoi. Vérifiez sa configuration.']);
}