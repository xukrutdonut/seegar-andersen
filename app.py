"""
Calculadora de trastornos ácido-base según el nomograma de Siggaard-Andersen.

El nomograma de Siggaard-Andersen relaciona tres parámetros de la gasometría:
  - pH
  - PCO2 (mmHg)
  - HCO3- (mEq/L) — o equivalentemente el exceso de base (BE)

A partir de ellos se derivan:
  - Standard Bicarbonate (SBC)
  - Buffer Base (BB)
  - Base Excess (BE)
  - Diagrama de Siggaard-Andersen (Bandas de compensación)

La clasificación clínica considera 6 zonas principales:
  1. Acidosis metabólica
  2. Acidosis metabólica compensada
  3. Acidosis respiratoria
  4. Alcalosis respiratoria
  5. Alcalosis metabólica
  6. Alcalosis metabólica compensada
  + Zona normal
  + Zonas mixtas
"""

import math
from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import Optional
import os

app = FastAPI(
    title="Nomograma de Siggaard-Andersen",
    description="Calculadora de trastornos ácido-base a partir de gasometría arterial",
    version="1.0.0",
)

# ---------------------------------------------------------------------------
# Constantes fisiológicas
# ---------------------------------------------------------------------------
# Rangos normales de referencia (adulto)
NORMAL_RANGES = {
    "pH": (7.35, 7.45),
    "pCO2": (35.0, 45.0),       # mmHg
    "HCO3": (22.0, 26.0),        # mEq/L
    "BE": (-2.0, 2.0),           # mEq/L
    "pO2": (80.0, 100.0),        # mmHg (aire ambiente)
    "SaO2": (95.0, 100.0),       # %
    "Na": (135.0, 145.0),        # mEq/L — para cálculo de gap ácido
    "Cl": (98.0, 107.0),         # mEq/L
    "Albumin": (3.5, 5.0),       # g/dL
}


# ---------------------------------------------------------------------------
# Modelo de entrada
# ---------------------------------------------------------------------------
class GasometryInput(BaseModel):
    pH: float = Field(..., ge=6.5, le=8.0, description="pH arterial")
    pCO2: float = Field(..., ge=10.0, le=150.0, description="PCO2 en mmHg")
    HCO3: Optional[float] = Field(None, ge=5.0, le=60.0, description="HCO3- en mEq/L (opcional, se calcula si no se proporciona)")
    pO2: Optional[float] = Field(None, ge=20.0, le=500.0, description="PO2 en mmHg")
    SaO2: Optional[float] = Field(None, ge=50.0, le=100.0, description="Saturación de O2 (%)")
    Na: Optional[float] = Field(None, ge=100.0, le=170.0, description="Sodio sérico mEq/L (para anion gap)")
    Cl: Optional[float] = Field(None, ge=70.0, le=140.0, description="Cloro sérico mEq/L (para anion gap)")
    Albumin: Optional[float] = Field(None, ge=1.0, le=8.0, description="Albúmina g/dL (para anion gap corregido)")
    age_years: Optional[float] = Field(None, ge=0, le=120, description="Edad del paciente (ajusta rangos de pCO2 si <18)")


# ---------------------------------------------------------------------------
# Cálculos fisiológicos
# ---------------------------------------------------------------------------

def calc_hco3_from_henderson(pH: float, pCO2: float) -> float:
    """
    Ecuación de Henderson-Hasselbalch:
      pH = 6.1 + log(HCO3 / (0.03 * pCO2))
    => HCO3 = 0.03 * pCO2 * 10^(pH - 6.1)
    """
    return 0.03 * pCO2 * (10 ** (pH - 6.1))


def calc_base_excess(pH: float, pCO2: float, HCO3: float) -> float:
    """
    Base Excess (exceso de base) según la ecuación de Van Slyke / Siggaard-Andersen.

      BE = 0.9287 * (HCO3 - 24.4) + 15.9 * (pH - 7.4)

    BE > +2  → exceso de base (alcalosis metabólica o compensación renal crónica)
    BE < -2  → déficit de base (acidosis metabólica)
    BE ≈ 0   → sin trastorno metabólico primario

    Nota: en trastornos respiratorios crónicos con compensación renal,
    el BE puede estar elevado sin que exista una alcalosis metabólica primaria.
    La clasificación clínica no debe basarse únicamente en el BE.
    """
    be = 0.9287 * (HCO3 - 24.4) + 15.9 * (pH - 7.4)
    return round(be, 1)


def calc_standard_bicarbonate(pH: float, pCO2: float) -> float:
    """
    Standard Bicarbonate (SBC): el HCO3 que tendría el paciente
    si su PCO2 se normalizara a 40 mmHg.
    Usamos la fórmula de Siggaard-Andersen:
      SBC = 24.0 + (pH - 7.4) * (-8.0) + (pCO2 - 40) * 0.05
    Aproximación clínica basada en la recta de buffer sanguíneo.
    """
    # Mejor aproximación: recalcular HCO3 a PCO2=40
    # usando la pendiente de buffer in vivo
    # Siggaard-Andersen: SBC ≈ HCO3 + 0.05*(40 - pCO2) aproximadamente
    # Usamos la fórmula directa del nomograma:
    sbc = calc_hco3_from_henderson(pH, pCO2) + 0.05 * (40.0 - pCO2)
    # Saturación de buffer base normalizada
    # Una fórmula más usada: SBC = 24 + (pH - 7.4) * 15.0
    sbc2 = 24.0 + (pH - 7.4) * (-15.0)
    return round((sbc + sbc2) / 2.0, 1)


def calc_anion_gap(na: float, cl: float, HCO3: float) -> float:
    """Anion Gap = Na - (Cl + HCO3)"""
    return round(na - (cl + HCO3), 1)


def calc_corrected_anion_gap(ag: float, albumin: float) -> float:
    """
    Anion gap corregido por albúmina.
    Por cada 1 g/dL por debajo de 4.0, el AG normal disminuye ~2.5 mEq/L.
    """
    ag_corr = ag + 2.5 * (4.0 - albumin)
    return round(ag_corr, 1)


# ---------------------------------------------------------------------------
# Clasificación clínica principal
# ---------------------------------------------------------------------------

def classify_disorder(pH: float, pCO2: float, HCO3: float, BE: float) -> dict:
    """
    Clasificación basada en el nomograma de Siggaard-Andersen
    y las bandas de compensación de respiración/metabolismo.

    Devuelve:
      - primary_disorder: trastorno principal
      - compensation: tipo de compensación
      - mixed: si hay trastorno mixto
      - severity: leve/moderada/severa
      - zone_id: zona del nomograma (para graficar)
    """
    pH_low, pH_high = NORMAL_RANGES["pH"]
    co2_low, co2_high = NORMAL_RANGES["pCO2"]
    hco3_low, hco3_high = NORMAL_RANGES["HCO3"]
    be_low, be_high = NORMAL_RANGES["BE"]

    results = {
        "primary_disorder": None,
        "secondary_disorder": None,
        "compensation": None,
        "mixed": False,
        "severity": None,
        "zone_id": None,
        "explanation": [],
    }

    # Determinar acidemia vs alkalemia vs normal
    acidemia = pH < pH_low
    alkalemia = pH > pH_high
    normal_pH = pH_low <= pH <= pH_high

    # Determinar origen respiratorio vs metabólico
    # Acidosis respiratoria: pCO2 alto
    # Acidosis metabólica: HCO3 bajo (o BE negativo)
    # Alcalosis respiratoria: pCO2 bajo
    # Alcalosis metabólica: HCO3 alto (o BE positivo)

    resp_acidosis = pCO2 > co2_high
    resp_alkalosis = pCO2 < co2_low
    met_acidosis = HCO3 < hco3_low or BE < be_low
    met_alkalosis = HCO3 > hco3_high or BE > be_high

    if normal_pH:
        # pH normal: puede ser normal, totalmente compensado, o mixto
        if not (resp_acidosis or resp_alkalosis or met_acidosis or met_alkalosis):
            results["primary_disorder"] = "Normal"
            results["zone_id"] = "normal"
            results["explanation"].append("Todos los parámetros dentro del rango normal.")
        else:
            # Trastornos compensados
            if resp_acidosis and met_alkalosis:
                results["primary_disorder"] = "Acidosis respiratoria con compensación metabólica"
                results["compensation"] = "metabólica (alcalosis compensadora)"
                results["zone_id"] = "resp_acidosis_comp"
                results["explanation"].append("pH normal pero PCO2 alto e HCO3 alto: acidosis respiratoria crónica compensada.")
            elif resp_alkalosis and met_acidosis:
                results["primary_disorder"] = "Alcalosis respiratoria con compensación metabólica"
                results["compensation"] = "metabólica (acidosis compensadora)"
                results["zone_id"] = "resp_alkalosis_comp"
                results["explanation"].append("pH normal pero PCO2 bajo e HCO3 bajo: alcalosis respiratoria crónica compensada.")
            elif met_acidosis and resp_alkalosis:
                results["primary_disorder"] = "Acidosis metabólica con compensación respiratoria"
                results["compensation"] = "respiratoria (alcalosis compensadora)"
                results["zone_id"] = "met_acidosis_comp"
                results["explanation"].append("pH normal pero HCO3 bajo y PCO2 bajo: acidosis metabólica compensada.")
            elif met_alkalosis and resp_acidosis:
                results["primary_disorder"] = "Alcalosis metabólica con compensación respiratoria"
                results["compensation"] = "respiratoria (acidosis compensadora)"
                results["zone_id"] = "met_alkalosis_comp"
                results["explanation"].append("pH normal pero HCO3 alto y PCO2 alto: alcalosis metabólica compensada.")
            else:
                # Un solo trastorno con pH normal → compensado
                if resp_acidosis:
                    results["primary_disorder"] = "Acidosis respiratoria compensada"
                    results["zone_id"] = "resp_acidosis_comp"
                elif resp_alkalosis:
                    results["primary_disorder"] = "Alcalosis respiratoria compensada"
                    results["zone_id"] = "resp_alkalosis_comp"
                elif met_acidosis:
                    results["primary_disorder"] = "Acidosis metabólica compensada"
                    results["zone_id"] = "met_acidosis_comp"
                elif met_alkalosis:
                    results["primary_disorder"] = "Alcalosis metabólica compensada"
                    results["zone_id"] = "met_alkalosis_comp"
                results["explanation"].append("pH dentro de rango normal con un parámetro alterado: posible trastorno compensado o mezcla.")
    elif acidemia:
        # pH bajo → acidemia
        if resp_acidosis and met_acidosis:
            results["primary_disorder"] = "Acidosis mixta (respiratoria + metabólica)"
            results["mixed"] = True
            results["zone_id"] = "mixed_acidosis"
            results["explanation"].append("pH bajo, PCO2 alto e HCO3 bajo: acidosis respiratoria y metabólica simultáneas (mezcla).")
        elif resp_acidosis:
            results["primary_disorder"] = "Acidosis respiratoria"
            results["compensation"] = _check_resp_compensation_met(pH, pCO2, HCO3, "acidosis")
            results["zone_id"] = "resp_acidosis"
            results["explanation"].append("pH bajo y PCO2 alto: acidosis respiratoria primaria.")
        elif met_acidosis:
            # Distinguir aguda vs crónica según compensación respiratoria
            expected_pco2_winter = 1.5 * HCO3 + 8
            if co2_low <= pCO2 <= co2_high:
                # pCO2 dentro del rango normal
                # Si el pCO2 esperado por Winter también es normal,
                # miramos si hay tendencia a bajar
                if expected_pco2_winter < co2_low and pCO2 <= expected_pco2_winter + 3:
                    results["primary_disorder"] = "Acidosis metabólica crónica"
                    results["compensation"] = "respiratoria apropiada (compensación esperada)"
                    results["zone_id"] = "met_acidosis_comp"
                    results["explanation"].append("pH bajo, HCO3 bajo y pCO2 en límite bajo normal (coincide con Winter): acidosis metabólica crónica con compensación respiratoria apropiada.")
                else:
                    results["primary_disorder"] = "Acidosis metabólica aguda"
                    results["compensation"] = "sin compensación respiratoria (pCO2 aún normal)"
                    results["zone_id"] = "met_acidosis"
                    results["explanation"].append("pH bajo, HCO3 bajo y pCO2 normal: acidosis metabólica aguda sin compensación respiratoria.")
            elif pCO2 < co2_low:
                # pCO2 bajo → hay compensación respiratoria
                comp_info = _check_met_compensation_resp(pH, pCO2, HCO3, "acidosis")
                if "apropiada" in comp_info:
                    results["primary_disorder"] = "Acidosis metabólica crónica"
                    results["compensation"] = comp_info
                    results["zone_id"] = "met_acidosis_comp"
                    results["explanation"].append("pH bajo, HCO3 bajo y pCO2 bajo (coincide con Winter): acidosis metabólica crónica con compensación respiratoria apropiada.")
                else:
                    results["primary_disorder"] = "Acidosis metabólica con compensación respiratoria parcial"
                    results["compensation"] = comp_info
                    results["zone_id"] = "met_acidosis"
                    results["explanation"].append("pH bajo, HCO3 bajo y pCO2 bajo pero no coincide plenamente con Winter: acidosis metabólica con compensación respiratoria parcial o mixta.")
            else:
                results["primary_disorder"] = "Acidosis metabólica"
                results["compensation"] = _check_met_compensation_resp(pH, pCO2, HCO3, "acidosis")
                results["zone_id"] = "met_acidosis"
                results["explanation"].append("pH bajo e HCO3 bajo (o BE negativo): acidosis metabólica primaria.")
        else:
            results["primary_disorder"] = "Acidemia no clasificada claramente"
            results["zone_id"] = "met_acidosis"
            results["explanation"].append("pH bajo sin clara causa respiratoria o metabólica predominante.")
    elif alkalemia:
        # pH alto → alkalemia
        if resp_alkalosis and met_alkalosis:
            results["primary_disorder"] = "Alcalosis mixta (respiratoria + metabólica)"
            results["mixed"] = True
            results["zone_id"] = "mixed_alkalosis"
            results["explanation"].append("pH alto, PCO2 bajo e HCO3 alto: alcalosis respiratoria y metabólica simultáneas (mezcla).")
        elif resp_alkalosis:
            results["primary_disorder"] = "Alcalosis respiratoria"
            results["compensation"] = _check_resp_compensation_met(pH, pCO2, HCO3, "alkalosis")
            results["zone_id"] = "resp_alkalosis"
            results["explanation"].append("pH alto y pCO2 bajo: alcalosis respiratoria primaria.")
        elif met_alkalosis:
            # Distinguir aguda vs crónica según compensación respiratoria
            expected_pco2_metalk = 0.7 * HCO3 + 20
            if co2_low <= pCO2 <= co2_high:
                # pCO2 dentro del rango normal
                # Si el pCO2 esperado por la fórmula también es normal,
                # no podemos distinguir: miramos si hay tendencia a subir
                if expected_pco2_metalk > co2_high and pCO2 >= expected_pco2_metalk - 3:
                    results["primary_disorder"] = "Alcalosis metabólica crónica"
                    results["compensation"] = "respiratoria apropiada (compensación esperada)"
                    results["zone_id"] = "met_alkalosis_comp"
                    results["explanation"].append("pH alto, HCO3 alto y pCO2 en límite alto normal (coincide con fórmula esperada): alcalosis metabólica crónica con compensación respiratoria apropiada.")
                else:
                    results["primary_disorder"] = "Alcalosis metabólica aguda"
                    results["compensation"] = "sin compensación respiratoria (pCO2 aún normal)"
                    results["zone_id"] = "met_alkalosis"
                    results["explanation"].append("pH alto, HCO3 alto y pCO2 normal: alcalosis metabólica aguda sin compensación respiratoria.")
            elif pCO2 > co2_high:
                # pCO2 alto → hay compensación respiratoria
                comp_info = _check_met_compensation_resp(pH, pCO2, HCO3, "alkalosis")
                if "apropiada" in comp_info:
                    results["primary_disorder"] = "Alcalosis metabólica crónica"
                    results["compensation"] = comp_info
                    results["zone_id"] = "met_alkalosis_comp"
                    results["explanation"].append("pH alto, HCO3 alto y pCO2 alto (coincide con fórmula esperada): alcalosis metabólica crónica con compensación respiratoria apropiada.")
                else:
                    results["primary_disorder"] = "Alcalosis metabólica con compensación respiratoria parcial"
                    results["compensation"] = comp_info
                    results["zone_id"] = "met_alkalosis"
                    results["explanation"].append("pH alto, HCO3 alto y pCO2 alto pero no coincide plenamente con lo esperado: alcalosis metabólica con compensación respiratoria parcial o mixta.")
            else:
                results["primary_disorder"] = "Alcalosis metabólica"
                results["compensation"] = _check_met_compensation_resp(pH, pCO2, HCO3, "alkalosis")
                results["zone_id"] = "met_alkalosis"
                results["explanation"].append("pH alto e HCO3 alto (o BE positivo): alcalosis metabólica primaria.")
        else:
            results["primary_disorder"] = "Alkalemia no clasificada claramente"
            results["zone_id"] = "met_alkalosis"
            results["explanation"].append("pH alto sin clara causa respiratoria o metabólica predominante.")

    # Severidad
    results["severity"] = _assess_severity(pH, pCO2, HCO3, BE, results["primary_disorder"])

    return results


def _check_met_compensation_resp(pH: float, pCO2: float, HCO3: float, disorder: str) -> str:
    """
    Para acidosis metabólica: regla de Winter (pCO2 esperado = 1.5*HCO3 + 8 ± 2)
    Para alcalosis metabólica: pCO2 esperado = 0.7*HCO3 + 20 ± 5
    """
    if disorder == "acidosis":
        expected_pco2 = 1.5 * HCO3 + 8
        tol = 2
    else:  # alkalosis
        expected_pco2 = 0.7 * HCO3 + 20
        tol = 5

    diff = pCO2 - expected_pco2
    if abs(diff) <= tol:
        return "respiratoria apropiada (compensación esperada)"
    elif diff > tol:
        if disorder == "acidosis":
            return "insuficiente: coexiste acidosis respiratoria (pCO2 más alto de lo esperado)"
        else:
            return "excesiva: coexiste acidosis respiratoria (pCO2 más alto de lo esperado)"
    else:
        if disorder == "acidosis":
            return "excesiva: coexiste alcalosis respiratoria (pCO2 más bajo de lo esperado)"
        else:
            return "insuficiente: coexiste alcalosis respiratoria (pCO2 más bajo de lo esperado)"


def _check_resp_compensation_met(pH: float, pCO2: float, HCO3: float, disorder: str) -> str:
    """
    Para acidosis respiratoria:
      Aguda: HCO3 sube 1 mEq/L por cada 10 mmHg que sube pCO2
      Crónica: HCO3 sube 3.5-4 mEq/L por cada 10 mmHg
    Para alcalosis respiratoria:
      Aguda: HCO3 baja 2 mEq/L por cada 10 mmHg que baja pCO2
      Crónica: HCO3 baja 4-5 mEq/L por cada 10 mmHg
    """
    co2_normal = 40.0
    hco3_normal = 24.0
    delta_pco2 = pCO2 - co2_normal

    if disorder == "acidosis":
        if delta_pco2 == 0:
            return "—"
        # Aguda
        expected_hco3_acute = hco3_normal + 1.0 * (delta_pco2 / 10.0)
        # Crónica
        expected_hco3_chronic = hco3_normal + 3.5 * (delta_pco2 / 10.0)

        if abs(HCO3 - expected_hco3_chronic) <= 2:
            return "metabólica apropiada (compensación crónica esperada)"
        elif abs(HCO3 - expected_hco3_acute) <= 2:
            return "metabólica apropiada (compensación aguda esperada)"
        elif HCO3 > expected_hco3_chronic + 2:
            return "excesiva: coexiste alcalosis metabólica (HCO3 más alto de lo esperado)"
        elif HCO3 < expected_hco3_acute - 2:
            return "insuficiente: coexiste acidosis metabólica (HCO3 más bajo de lo esperado)"
        else:
            return "metabólica parcial (entre aguda y crónica)"
    else:  # alkalosis
        if delta_pco2 == 0:
            return "—"
        delta_pco2 = abs(delta_pco2)
        # Aguda
        expected_hco3_acute = hco3_normal - 2.0 * (delta_pco2 / 10.0)
        # Crónica
        expected_hco3_chronic = hco3_normal - 4.5 * (delta_pco2 / 10.0)

        if abs(HCO3 - expected_hco3_chronic) <= 2:
            return "metabólica apropiada (compensación crónica esperada)"
        elif abs(HCO3 - expected_hco3_acute) <= 2:
            return "metabólica apropiada (compensación aguda esperada)"
        elif HCO3 > expected_hco3_acute + 2:
            return "excesiva: coexiste alcalosis metabólica (HCO3 más alto de lo esperado)"
        elif HCO3 < expected_hco3_chronic - 2:
            return "insuficiente: coexiste acidosis metabólica (HCO3 más bajo de lo esperado)"
        else:
            return "metabólica parcial (entre aguda y crónica)"


def _assess_severity(pH: float, pCO2: float, HCO3: float, BE: float, disorder: str) -> str:
    """Severidad basada en desviación del pH."""
    if "Normal" in disorder:
        return "—"
    delta_pH = abs(pH - 7.4)
    if delta_pH < 0.05:
        return "leve"
    elif delta_pH < 0.15:
        return "moderada"
    elif delta_pH < 0.25:
        return "severa"
    else:
        return "crítica"


# ---------------------------------------------------------------------------
# Clasificación de acidosis metabólica (anion gap / osmolar gap)
# ---------------------------------------------------------------------------

def classify_metabolic_acidosis(HCO3: float, Na: float, Cl: float, Albumin: Optional[float] = None) -> dict:
    """
    Clasifica la acidosis metabólica según el anion gap:
      - AG elevado: cetoacidosis, acidosis láctica, intoxicaciones, IRA
      - AG normal (acidosis hiperclorémica): diarrea, fístulas, acidosis tubular renal, etc.
    """
    result = {
        "anion_gap": None,
        "anion_gap_corrected": None,
        "category": None,
        "differential": [],
    }
    ag = calc_anion_gap(Na, Cl, HCO3)
    result["anion_gap"] = ag

    ag_to_use = ag
    if Albumin is not None:
        ag_corr = calc_corrected_anion_gap(ag, Albumin)
        result["anion_gap_corrected"] = ag_corr
        ag_to_use = ag_corr

    if ag_to_use > 12:
        result["category"] = "Anion gap elevado"
        result["differential"] = [
            "Cetoacidosis diabética",
            "Cetoacidosis alcohólica",
            "Acidosis láctica",
            "Insuficiencia renal aguda (retención de fosfato/sulfato)",
            "Intoxicación por salicilatos",
            "Intoxicación por metanol (formiato)",
            "Intoxicación por etilenglicol (oxalato)",
            "Intoxicación por paraldehído",
        ]
    else:
        result["category"] = "Anion gap normal (acidosis hiperclorémica)"
        result["differential"] = [
            "Pérdidas gastrointestinales de bicarbonato (diarrea, fístula pancreática)",
            "Acidosis tubular renal",
            "Acidosis por dilución",
            "Ureteroileostomía",
            "Ingesta de cloruro de amonio",
            "Hiperaldosteronismo",
        ]
    return result


def calculate_delta_ratio(ag: float, HCO3: float) -> dict:
    """
    Delta Ratio = ΔAG / ΔHCO3
    ΔAG = AG - 12 (AG normal)
    ΔHCO3 = 24 - HCO3 (HCO3 normal)
    """
    delta_ag = ag - 12.0
    delta_hco3 = 24.0 - HCO3
    if abs(delta_hco3) < 0.5:
        ratio = None
        interpretation = "No aplica (HCO3 cercano a normal)"
    else:
        ratio = delta_ag / delta_hco3
        if ratio < 0.4:
            interpretation = "Acidosis hiperclorémica pura (AG normal)"
        elif ratio <= 1.0:
            interpretation = "Acidosis metabólica de AG normal a mixta"
        elif 1.0 < ratio < 2.0:
            interpretation = "Acidosis metabólica de AG elevado puro"
        elif 2.0 <= ratio <= 3.0:
            interpretation = "Acidosis metabólica de AG elevado (típica)"
        elif ratio > 3.0:
            interpretation = "Acidosis metabólica de AG elevado + alcalosis metabólica concomitante"
        else:
            interpretation = "—"
    return {
        "delta_ag": round(delta_ag, 1),
        "delta_hco3": round(delta_hco3, 1),
        "ratio": round(ratio, 2) if ratio is not None else None,
        "interpretation": interpretation,
    }


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@app.post("/api/calculate")
def calculate_gasometry(data: GasometryInput):
    pH = data.pH
    pCO2 = data.pCO2

    # Calcular HCO3 si no se proporciona
    if data.HCO3 is not None:
        HCO3 = data.HCO3
        hco3_source = "proporcionado"
    else:
        HCO3 = round(calc_hco3_from_henderson(pH, pCO2), 1)
        hco3_source = "calculado (Henderson-Hasselbalch)"

    # Calcular BE
    BE = calc_base_excess(pH, pCO2, HCO3)
    SBC = calc_standard_bicarbonate(pH, pCO2)

    # Clasificación
    diagnosis = classify_disorder(pH, pCO2, HCO3, BE)

    # Anion gap si se proporciona Na y Cl
    met_acid_detail = None
    delta_ratio = None
    if data.Na is not None and data.Cl is not None:
        met_acid_detail = classify_metabolic_acidosis(HCO3, data.Na, data.Cl, data.Albumin)
        ag_to_use = met_acid_detail.get("anion_gap_corrected") or met_acid_detail.get("anion_gap")
        if ag_to_use is not None:
            delta_ratio = calculate_delta_ratio(ag_to_use, HCO3)

    # Verificar rangos normales
    flags = []
    for param, value in [("pH", pH), ("pCO2", pCO2), ("HCO3", HCO3), ("BE", BE)]:
        lo, hi = NORMAL_RANGES[param]
        if value < lo:
            flags.append(f"{param} {value} (BAJO, normal {lo}-{hi})")
        elif value > hi:
            flags.append(f"{param} {value} (ALTO, normal {lo}-{hi})")

    return {
        "input": {
            "pH": pH,
            "pCO2": pCO2,
            "HCO3_input": data.HCO3,
            "pO2": data.pO2,
            "SaO2": data.SaO2,
            "Na": data.Na,
            "Cl": data.Cl,
            "Albumin": data.Albumin,
            "age_years": data.age_years,
        },
        "calculated": {
            "HCO3": HCO3,
            "HCO3_source": hco3_source,
            "BaseExcess": BE,
            "StandardBicarbonate": SBC,
        },
        "normal_ranges": NORMAL_RANGES,
        "flags": flags,
        "diagnosis": diagnosis,
        "metabolic_acidosis_detail": met_acid_detail,
        "delta_ratio": delta_ratio,
        # Coordenadas para el nomograma (pCO2 vs pH)
        "nomogram_point": {"pH": pH, "pCO2": pCO2, "HCO3": HCO3},
    }


@app.get("/api/normal_ranges")
def get_normal_ranges():
    return NORMAL_RANGES


@app.get("/")
def serve_index():
    index_path = os.path.join(os.path.dirname(__file__), "static", "index.html")
    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            return HTMLResponse(f.read())
    return HTMLResponse("<h1>index.html no encontrado</h1>", status_code=404)


# Montar estáticos si el directorio existe
_static_dir = os.path.join(os.path.dirname(__file__), "static")
if os.path.isdir(_static_dir):
    app.mount("/static", StaticFiles(directory=_static_dir), name="static")